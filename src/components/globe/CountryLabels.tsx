"use client";

import { useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CanvasTexture,
  Group,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import { COUNTRY_LABELS } from "@/lib/globe-config";
import {
  getCountryLabelAnchors,
  spaceCountryLabels,
} from "@/lib/geography/labels";
import type { CountryLabelAnchor, CountryRecord } from "@/types/geography";

const worldPos = new Vector3();
const cameraDir = new Vector3();

function labelLimit(distance: number): {
  count: number;
  minAngle: number;
} {
  if (distance > COUNTRY_LABELS.farDistance) {
    return { count: COUNTRY_LABELS.farCount, minAngle: COUNTRY_LABELS.farMinAngle };
  }
  if (distance > COUNTRY_LABELS.midDistance) {
    return { count: COUNTRY_LABELS.midCount, minAngle: COUNTRY_LABELS.midMinAngle };
  }
  return { count: Number.POSITIVE_INFINITY, minAngle: COUNTRY_LABELS.closeMinAngle };
}

function scaleForRank(rank: number): number {
  if (rank < 8) return 0.088;
  if (rank < 18) return 0.07;
  if (rank < 32) return 0.056;
  return 0.045;
}

/**
 * Country name rendered to a small canvas sprite.
 * (Replaced drei/troika SDF text, which drew huge black rectangles
 * on some GPUs instead of glyphs.)
 */
function makeLabelSprite(name: string, rank: number): Sprite {
  const fontPx = 44;
  const padX = 18;
  const padY = 10;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return new Sprite();

  ctx.font = `600 ${fontPx}px system-ui, sans-serif`;
  const textWidth = Math.ceil(ctx.measureText(name).width);
  canvas.width = textWidth + padX * 2;
  canvas.height = fontPx + padY * 2;

  const draw = canvas.getContext("2d");
  if (!draw) return new Sprite();
  draw.font = `600 ${fontPx}px system-ui, sans-serif`;
  draw.textAlign = "center";
  draw.textBaseline = "middle";
  draw.lineWidth = 9;
  draw.strokeStyle = "rgba(2, 12, 27, 0.92)";
  draw.strokeText(name, canvas.width / 2, canvas.height / 2 + 2);
  draw.fillStyle = "#f8fafc";
  draw.fillText(name, canvas.width / 2, canvas.height / 2 + 2);

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;

  const material = new SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    // Labels sit on the surface; depth-testing clips letters at the limb.
    // Back-side labels are culled by the facing check instead.
    depthTest: false,
  });
  const sprite = new Sprite(material);
  const height = scaleForRank(rank);
  sprite.scale.set(height * (canvas.width / canvas.height), height, 1);
  sprite.renderOrder = 10;
  sprite.raycast = () => {};
  return sprite;
}

function CountryLabel({ anchor }: { anchor: CountryLabelAnchor }) {
  const groupRef = useRef<Group>(null);
  const sprite = useMemo(
    () => makeLabelSprite(anchor.name, anchor.rank),
    [anchor.name, anchor.rank],
  );

  useFrame(({ camera }) => {
    const group = groupRef.current;
    if (!group) return;

    group.getWorldPosition(worldPos);
    worldPos.normalize();
    cameraDir.copy(camera.position).normalize();
    group.visible = worldPos.dot(cameraDir) > COUNTRY_LABELS.facingDot;
  });

  return (
    <group ref={groupRef} position={anchor.position}>
      <primitive object={sprite} />
    </group>
  );
}

/**
 * Country names as canvas sprites pinned to the sphere surface.
 * Nearby names are culled so labels do not sit on top of each other.
 */
export function CountryLabels({
  countries,
}: {
  countries: readonly CountryRecord[];
}) {
  const anchors = useMemo(() => getCountryLabelAnchors(countries), [countries]);
  const [tier, setTier] = useState(() => labelLimit(4.35));
  const tierRef = useRef(tier);

  useFrame(({ camera }) => {
    const next = labelLimit(camera.position.length());
    if (
      next.count !== tierRef.current.count ||
      next.minAngle !== tierRef.current.minAngle
    ) {
      tierRef.current = next;
      setTier(next);
    }
  });

  const visible = useMemo(
    () => spaceCountryLabels(anchors, tier.minAngle, tier.count),
    [anchors, tier],
  );

  return (
    <group name="country-labels">
      {visible.map((anchor) => (
        <CountryLabel key={anchor.id} anchor={anchor} />
      ))}
    </group>
  );
}
