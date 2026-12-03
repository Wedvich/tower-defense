import { describe, expect, it } from 'vitest';
import { isSoftwareGl } from './softwareGl.ts';

describe('isSoftwareGl', () => {
  it.each([
    // Headless Chromium on Linux, read from a real run.
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'Google SwiftShader',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'ANGLE (Mesa, llvmpipe (LLVM 17.0.6 256 bits), OpenGL 4.5)',
    'softpipe',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
  ])('accepts %s', (renderer) => {
    expect(isSoftwareGl(renderer)).toBe(true);
  });

  it.each([
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)',
    'Mesa Intel(R) UHD Graphics 620 (KBL GT2)',
    'AMD Radeon RX 6800 (radeonsi, navi21, LLVM 15.0.7, DRM 3.49)',
    'WebKit WebGL',
    '',
  ])('rejects %j', (renderer) => {
    expect(isSoftwareGl(renderer)).toBe(false);
  });
});
