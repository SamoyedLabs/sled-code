// The commands and events of apps/desktop/src/remote-desktop/WindowsEngine.ts.
#pragma once
#include <cstdint>
#include <functional>
#include <string>
#include <vector>

#include "host.h"

struct IceServer {
  std::vector<std::string> urls;
  std::string username, credential;
};
struct Command {
  std::string type, request, session, offer, quality, channel, data;
  std::vector<IceServer> servers;
  bool relay_only = false, details = false, files = false, audio = false, binary = false;
  double refresh = 60, expires_ms = 0;
  Target target;
};
struct EngineEvent {
  std::string type;     // ready, answer, message or ended
  std::string id;       // the pin, request or session
  std::string channel;  // of a message
  std::string data;     // an answer or message
  bool binary = false, lost = false;
};

// Both return at once. Events come from the engine's own threads.
void engine_start(std::function<void(EngineEvent)> emit);
void engine_command(Command command);
/** The size of the events that the app has not taken yet. */
size_t engine_undelivered();
