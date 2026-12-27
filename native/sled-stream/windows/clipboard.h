#pragma once

enum { MAX_CLIP_BYTES = 8192 };

// Only read content copied since the current sharing interval. Honor Windows
// history/cloud exclusions as well as KeePass's private clipboard marker.
static bool may_read(DWORD baseline) {
    const WCHAR *markers[] = {L"ExcludeClipboardContentFromMonitorProcessing",
        L"CanIncludeInClipboardHistory", L"CanUploadToCloudClipboard", L"Clipboard Viewer Ignore"};
    DWORD current = GetClipboardSequenceNumber();
    if (!baseline || !current || current == baseline) return false;
    for (unsigned i = 0; i < sizeof markers / sizeof markers[0]; i++) {
        UINT format = RegisterClipboardFormatW(markers[i]);
        if (!format || IsClipboardFormatAvailable(format)) return false;
    }
    return true;
}

static int read_clipboard(DWORD baseline, char *bytes) {
    if (!may_read(baseline)) return 0;
    HANDLE block = GetClipboardData(CF_UNICODETEXT);
    if (!block) return 0;
    size_t capacity = GlobalSize(block) / sizeof(WCHAR);
    const WCHAR *text = GlobalLock(block);
    if (!text) return 0;
    int size = 0, length = 0;
    while ((size_t)length < capacity && length <= MAX_CLIP_BYTES && text[length]) length++;
    if (length && length <= MAX_CLIP_BYTES && (size_t)length < capacity)
        size = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, length, bytes, MAX_CLIP_BYTES, NULL, NULL);
    GlobalUnlock(block);
    return size;
}

static bool write_clipboard(const char *hex) {
    size_t length = strlen(hex);
    if (!length || length % 2 || length > 2 * MAX_CLIP_BYTES) return false;
    char bytes[MAX_CLIP_BYTES];
    const char *digits = "0123456789abcdef";
    for (size_t i = 0; i < length; i += 2) {
        const char *hi = strchr(digits, hex[i]), *lo = strchr(digits, hex[i+1]);
        if (!hi || !lo || (hi == digits && lo == digits)) return false;
        bytes[i/2] = (char)((hi - digits) * 16 + (lo - digits));
    }
    UINT exclude = RegisterClipboardFormatW(L"ExcludeClipboardContentFromMonitorProcessing");
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes, (int)length / 2, NULL, 0);
    if (!count || !exclude) return false;
    HANDLE block = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, (count + 1) * sizeof(WCHAR));
    HANDLE marker = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, sizeof(DWORD));
    WCHAR *out = block ? GlobalLock(block) : NULL;
    bool ok = out && MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes, (int)length / 2, out, count) == count;
    if (out) GlobalUnlock(block);
    if (ok && marker && EmptyClipboard() && SetClipboardData(exclude, marker)) {
        marker = NULL;
        if (SetClipboardData(CF_UNICODETEXT, block)) return true;
    }
    if (block) GlobalFree(block);
    if (marker) GlobalFree(marker);
    return false;
}

// The path of the one file copied in Explorer, as "file:" and UTF-8 hex. Empty when there is none.
static bool copied_file(DWORD baseline) {
    char path[4 * MAX_PATH];
    int count = 0;
    HWND owner = CreateWindowExW(0, L"STATIC", NULL, 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, NULL, NULL);
    if (owner && OpenClipboard(owner)) {
        HANDLE block = may_read(baseline) ? GetClipboardData(CF_HDROP) : NULL;
        const char *drop = block ? GlobalLock(block) : NULL;
        if (drop) {
            // DROPFILES: the list's byte offset first, and whether it holds wide text last.
            size_t size = GlobalSize(block);
            DWORD head[5];
            if (size >= sizeof head) {
                memcpy(head, drop, sizeof head);
                if (head[4] && head[0] >= sizeof head && head[0] < size && !(head[0] % sizeof(WCHAR))) {
                    const WCHAR *name = (const WCHAR *)(drop + head[0]);
                    size_t room = (size - head[0]) / sizeof(WCHAR), length = 0;
                    while (length < room && name[length]) length++;
                    if (length && length < MAX_PATH && length + 1 < room && !name[length + 1])
                        count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, name, (int)length,
                            path, sizeof path, NULL, NULL);
                }
            }
            GlobalUnlock(block);
        }
        CloseClipboard();
    }
    if (owner) DestroyWindow(owner);
    printf("file:");
    for (int i = 0; i < count; i++) printf("%02x", (unsigned char)path[i]);
    putchar('\n');
    return !fflush(stdout) && !ferror(stdout);
}

static bool clipboard_command(const char *line, DWORD *baseline) {
    if (!strcmp(line, "clipreset")) {
        *baseline = GetClipboardSequenceNumber();
        return true;
    }
    if (!strcmp(line, "clipfile")) return copied_file(*baseline);
    if (strlen(line) < 17 || strspn(line + 5, "0123456789abcdef") != 8 || line[13] != ':') return false;
    bool get = !strcmp(line + 14, "get");
    if (!get && strncmp(line + 14, "put:", 4)) return false;
    char bytes[MAX_CLIP_BYTES];
    int count = 0;
    bool wrote = false;
    HWND owner = CreateWindowExW(0, L"STATIC", NULL, 0, 0, 0, 0, 0, HWND_MESSAGE, NULL, NULL, NULL);
    if (owner && OpenClipboard(owner)) {
        if (get) count = read_clipboard(*baseline, bytes);
        else wrote = write_clipboard(line + 18);
        CloseClipboard();
    }
    if (owner) DestroyWindow(owner);
    printf("%.14s%s", line, count ? "data:" : wrote ? "ok" : "denied");
    for (int i = 0; i < count; i++) printf("%02x", (unsigned char)bytes[i]);
    putchar('\n');
    return !fflush(stdout) && !ferror(stdout);
}
