import { Mesh, MeshStandardMaterial } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModel } from './index.ts';

describe('createModel', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders unknown asset ids as a magenta cube and warns once per id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const first = createModel('test.unknown');
    createModel('test.unknown');
    createModel('test.other');

    expect(first).toBeInstanceOf(Mesh);
    const material = first instanceof Mesh ? first.material : undefined;
    expect(material).toBeInstanceOf(MeshStandardMaterial);
    expect(material instanceof MeshStandardMaterial && material.color.getHex()).toBe(0xff00ff);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining('test.unknown'),
      expect.stringContaining('test.other'),
    ]);
  });
});
