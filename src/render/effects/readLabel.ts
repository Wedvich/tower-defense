import { Color, Mesh, type BufferGeometry, type Object3D } from 'three';
import { ATLAS, type GlyphId, type Layer } from './worldText.ts';

/** One drawn quad of a world text label, read back from its buffers. */
export interface DrawnQuad {
  readonly glyph: GlyphId;
  readonly layer: Layer;
  /** Label space, in tiles. */
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  /** Where the glyph's advance box starts. */
  readonly pen: number;
  /** The quad's vertex tint, as sRGB hex. */
  readonly tint: number;
}

/** Test support: a glyph as text, the coin as '●'. */
export function glyphText(glyph: GlyphId): string {
  if (glyph === 'coin') return '●';
  if (glyph === 'point') return '.';
  return String(glyph);
}

const LAYERS: readonly Layer[] = ['outline', 'fill'];

/** Test support: the quads a label draws, in draw order, told apart by their atlas cell. */
export function readLabel(geometry: BufferGeometry): DrawnQuad[] {
  const position = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');
  const color = geometry.getAttribute('color');
  const quads: DrawnQuad[] = [];
  for (let quad = 0; quad < geometry.drawRange.count / 6; quad++) {
    const v = quad * 4;
    for (const entry of ATLAS.glyphs) {
      for (const layer of LAYERS) {
        const cell = entry[layer];
        // The buffers hold 32-bit floats.
        if (Math.fround(cell.u0) !== uv.getX(v) || Math.fround(cell.v0) !== uv.getY(v)) continue;
        const x0 = position.getX(v);
        const tint = new Color(color.getX(v), color.getY(v), color.getZ(v)).getHex();
        quads.push({ glyph: entry.id, layer, x0, y0: position.getY(v), x1: position.getX(v + 2), y1: position.getY(v + 2), pen: x0 - entry.left, tint });
      }
    }
  }
  return quads;
}

/** Test support: the label mesh of a damage or gold text effect. */
export function labelMesh(effect: Object3D): Mesh {
  const mesh = effect.getObjectByName('text');
  if (!(mesh instanceof Mesh)) throw new Error('no text mesh');
  return mesh;
}

/** Test support: a text effect's label, left to right, the coin as '●'. */
export function labelText(effect: Object3D): string {
  return readLabel(labelMesh(effect).geometry)
    .filter((quad) => quad.layer === 'fill')
    .map((quad) => glyphText(quad.glyph))
    .join('');
}
