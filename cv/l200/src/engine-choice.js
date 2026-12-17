// One rule, used by the scene loader and by the studio itself.
export const WEAK_GPU = /SwiftShader|llvmpipe|Mali-[GT]?[0-9]{1,3}\b|Adreno \(TM\) [1-5][0-9]{2}\b|PowerVR|Intel.*(HD|UHD) Graphics/i;
export function chooseEngine(quality = 'auto', gl) {
  // The modern renderer cannot use WebGL 1. A saved High setting must
  // not block a browser that can still run the light renderer.
  if (!gl || typeof gl.texStorage2D !== 'function') return 'legacy';
  if (quality === 'high') return 'modern';
  if (quality === 'low') return 'legacy';
  let gpu = '';
  try {
    const e = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '';
  } catch {}
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
  return WEAK_GPU.test(gpu) || (navigator.hardwareConcurrency || 8) <= 4 || phone ? 'legacy' : 'modern';
}
