// The Executor build Sled Code runs for connected apps: https://github.com/UsefulSoftwareCo/executor
export const EXECUTOR_VERSION = "2.0.0-beta.108";

export interface ExecutorArchive {
  readonly url: string;
  readonly sha256: string;
}

const archive = (target: string, sha256: string): ExecutorArchive => ({
  url: `https://github.com/UsefulSoftwareCo/executor/releases/download/executor@${EXECUTOR_VERSION}/executor-${EXECUTOR_VERSION}-${target}.tgz`,
  sha256,
});

/** By `platform-arch`. Machines that are missing here use the apps another machine runs. */
export const EXECUTOR_ARCHIVES: Readonly<Partial<Record<string, ExecutorArchive>>> = {
  "darwin-arm64": archive(
    "darwin-arm64",
    "416e0b4dadeba112a18a796f80a33c01f6a673140ecea58130e7544b55f08353",
  ),
  "darwin-x64": archive(
    "darwin-x64",
    "58c8f23ffe04d4c44d614f9094c4470124ba0d3c994fad27a19c102f3a14dafc",
  ),
  "linux-arm64": archive(
    "linux-arm64",
    "41abe2de58bc6c5fb35c9c1787a264dce106b8453fc7a3f9de0074e776cd59cd",
  ),
  "linux-x64": archive(
    "linux-x64",
    "135b694b0db9be08c9f9509b14665fe1430b2a548bab418e2373155ae7dba70d",
  ),
  "win32-x64": archive(
    "win32-x64",
    "09f331976de9ad3d37fbfb2744ad02402c5f6bc18b153acff918167d6735d570",
  ),
};
