#pragma once
#include <d3d11_4.h>

#include "host.h"

/** Sends lossless pieces of the picture that stand still, over the video. */
struct ScreenDetails : Details {
  /** Every captured picture, at its own size and the size it is sent in. */
  virtual void frame(ID3D11Texture2D* picture, int from_width, int from_height, int width, int height) = 0;
};
/** Null when the graphics card cannot compare pictures. */
std::shared_ptr<ScreenDetails> open_details(ID3D11Device* device, DetailEvents events);
