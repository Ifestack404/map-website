"use client";

/**
 * Post-processing intentionally removed in the clean rebuild.
 * The EffectComposer/bloom layer painted black rectangles on some GPUs.
 * Kept as a no-op so older imports never break the build.
 */
export function GlobeEffects() {
  return null;
}
