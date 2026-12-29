import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { MotionRegistry } from './motionRegistry';

describe('export motion', () => {
  it('keeps the damage fade moving for 700 ms in video time despite extra display frames', () => {
    const registry = new MotionRegistry();
    registry.fixedStep = 1 / 30;
    registry.startDamageFade(700, 30);
    for (let f = 0; f <= 21; f++) {
      expect(registry.busy).toBe(true);
      registry.tick();
      registry.step(0.25);
      registry.step(0.5);
      expect(registry.damageProgress).toBeCloseTo(f / 21);
    }
    expect(registry.busy).toBe(false);
    registry.startDamageFade(700, 30);
    registry.tick();
    expect(registry.damageProgress).toBe(0);
    registry.startDamageFade(0, 30);
    expect(registry.busy).toBe(false);
  });

  it('settles retained moving meshes on a seek even when the destination is unchanged', () => {
    const registry = new MotionRegistry();
    const pose = { x: 9, y: 0, z: 0, rotZ: 0, rotY: 0, scale: 1 };
    registry.set('card', new Object3D(), null, pose, { ...pose, x: 2 });
    expect(registry.busy).toBe(true);
    registry.setSnap(true);
    expect(registry.pose('card')).toEqual(pose);
    expect(registry.busy).toBe(false);
  });
});

describe('MotionRegistry shadows', () => {
  it('casts a hovering card’s shadow further from it than a card at the same height', () => {
    const shadowAt = (hover: boolean) => {
      const registry = new MotionRegistry();
      const shadow = new Object3D();
      const pose = { x: 0, y: 0, z: 0.32, rotZ: 0, rotY: 0, scale: 1 };
      registry.set('card', new Object3D(), shadow, pose, null, hover);
      return shadow.position;
    };
    const resting = shadowAt(false);
    const hovering = shadowAt(true);
    expect(hovering.x).toBeGreaterThan(resting.x * 3);
    expect(hovering.y).toBeLessThan(resting.y * 3);
    expect(hovering.z).toBe(resting.z);
  });
});
