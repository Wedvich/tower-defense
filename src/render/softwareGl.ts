// Software rasterisers whose renderer string names them. Headless Chromium wraps SwiftShader in an ANGLE string:
// "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)".
const SOFTWARE_GL = /swiftshader|llvmpipe|softpipe|microsoft basic render driver/i;

/** Whether a WebGL renderer string (`UNMASKED_RENDERER_WEBGL`) names a software rasteriser. */
export function isSoftwareGl(renderer: string): boolean {
  return SOFTWARE_GL.test(renderer);
}

/**
 * Reads the unmasked renderer string from a throwaway WebGL2 context, since `antialias` is fixed once the real context
 * exists. Null when WebGL2 or `WEBGL_debug_renderer_info` is unavailable.
 */
export function probeRendererString(): string | null {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (gl === null) return null;
  try {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (info === null) return null;
    const renderer: unknown = gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    return typeof renderer === 'string' ? renderer : null;
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** MSAA costs software GL more per frame than anything else we can drop invisibly to GPU players (#426). */
export function wantsAntialias(): boolean {
  const renderer = probeRendererString();
  return renderer === null || !isSoftwareGl(renderer);
}
