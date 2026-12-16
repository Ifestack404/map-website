"use client";

/**
 * World Globe — clean rebuild.
 *
 * One self-contained scene: textured Earth, country borders, canvas-sprite
 * labels, click/search to focus a country. Deliberately NO post-processing
 * composer and NO SDF text renderer — both painted black rectangles on
 * some GPUs in the previous build.
 */

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls, Stars, useProgress, useTexture } from "@react-three/drei";
import {
  BackSide,
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";
import { FolderPanel } from "@/components/folder";
import { getWorldCountries, getCountryById } from "@/data/world";
import { useSelectedCountry } from "@/hooks/useCountryInteraction";
import { EARTH_RADIUS, EARTH_TEXTURES } from "@/lib/globe-config";
import {
  cartesianToLatLng,
  latLngToCartesian,
} from "@/lib/geography/coordinates";
import { findCountryAtLatLng } from "@/lib/geography/lookup";
import { clearSelection, selectCountry } from "@/state/countrySelection";
import { CountryLabels } from "./CountryLabels";

const R = EARTH_RADIUS;

/** Line segments for every country border ring, slightly above the surface. */
function useBorderGeometry(countryId: string | null, radiusScale: number) {
  return useMemo(() => {
    const countries = countryId
      ? [getCountryById(countryId)].filter(Boolean)
      : getWorldCountries();
    const positions: number[] = [];
    for (const country of countries) {
      if (!country) continue;
      for (const ring of country.rings) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lng1, lat1] = ring[i];
          const [lng2, lat2] = ring[i + 1];
          if (Math.abs(lng2 - lng1) > 180) continue; // antimeridian jump
          // Subdivide so long edges hug the sphere.
          const steps = Math.max(
            1,
            Math.ceil(Math.hypot(lng2 - lng1, lat2 - lat1) / 2),
          );
          for (let s = 0; s < steps; s++) {
            const a = s / steps;
            const b = (s + 1) / steps;
            positions.push(
              ...latLngToCartesian(
                lat1 + (lat2 - lat1) * a,
                lng1 + (lng2 - lng1) * a,
                R * radiusScale,
              ),
              ...latLngToCartesian(
                lat1 + (lat2 - lat1) * b,
                lng1 + (lng2 - lng1) * b,
                R * radiusScale,
              ),
            );
          }
        }
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new Float32BufferAttribute(positions, 3),
    );
    return geometry;
  }, [countryId, radiusScale]);
}

function Borders() {
  const geometry = useBorderGeometry(null, 1.004);
  return (
    <lineSegments geometry={geometry} raycast={() => {}}>
      <lineBasicMaterial color="#e2eefb" transparent opacity={0.45} />
    </lineSegments>
  );
}

function SelectedOutline() {
  const selected = useSelectedCountry();
  const geometry = useBorderGeometry(selected?.id ?? null, 1.008);
  if (!selected) return null;
  return (
    <lineSegments geometry={geometry} raycast={() => {}}>
      <lineBasicMaterial color="#22d3ee" transparent opacity={0.95} />
    </lineSegments>
  );
}

function EarthGroup() {
  const groupRef = useRef<Group>(null);
  const selected = useSelectedCountry();
  const countries = useMemo(() => getWorldCountries(), []);
  const lastInteract = useRef(0);

  const [colorMap, bumpMap] = useTexture([
    EARTH_TEXTURES.day,
    EARTH_TEXTURES.bump,
  ]);

  const targetVec = useMemo(() => {
    if (!selected) return null;
    const country = getCountryById(selected.id);
    if (!country) return null;
    const lat = (country.bbox.minLat + country.bbox.maxLat) / 2;
    const lng = country.bbox.crossesAntimeridian
      ? country.bbox.minLng
      : (country.bbox.minLng + country.bbox.maxLng) / 2;
    const [x, y, z] = latLngToCartesian(lat, lng, 1);
    return new Vector3(x, y, z).normalize();
  }, [selected]);

  const downPos = useRef<{ x: number; y: number } | null>(null);
  const scratchQuat = useMemo(() => new Quaternion(), []);
  const scratchDir = useMemo(() => new Vector3(), []);

  useFrame(({ camera }, delta) => {
    const group = groupRef.current;
    if (!group) return;
    if (targetVec) {
      // Face the selected country toward wherever the camera currently is.
      scratchDir.copy(camera.position).normalize();
      scratchDir.y += 0.1;
      scratchDir.normalize();
      scratchQuat.setFromUnitVectors(targetVec, scratchDir);
      group.quaternion.slerp(scratchQuat, Math.min(1, delta * 2.4));
    } else if (performance.now() - lastInteract.current > 2500) {
      group.rotateY(delta * 0.045);
    }
  });

  const onClick = (event: ThreeEvent<MouseEvent>) => {
    event.stopPropagation();
    // Ignore the click that ends a drag-rotate.
    if (
      downPos.current &&
      Math.hypot(
        event.clientX - downPos.current.x,
        event.clientY - downPos.current.y,
      ) > 6
    ) {
      return;
    }
    lastInteract.current = performance.now();
    const group = groupRef.current;
    if (!group) return;
    const local = group.worldToLocal(event.point.clone());
    const { lat, lng } = cartesianToLatLng(local.x, local.y, local.z);
    const hit = findCountryAtLatLng(lat, lng);
    if (hit) selectCountry(hit);
    else clearSelection();
  };

  return (
    <group
      ref={groupRef}
      onPointerDown={(event) => {
        lastInteract.current = performance.now();
        downPos.current = { x: event.clientX, y: event.clientY };
      }}
    >
      <mesh onClick={onClick}>
        <sphereGeometry args={[R, 64, 64]} />
        <meshStandardMaterial
          map={colorMap}
          map-colorSpace={SRGBColorSpace}
          bumpMap={bumpMap}
          bumpScale={0.04}
          roughness={0.62}
          metalness={0.05}
          emissive="#123a52"
          emissiveIntensity={0.42}
        />
      </mesh>
      {/* Soft atmosphere shell — plain transparent material, no shaders. */}
      <mesh scale={1.045} raycast={() => {}}>
        <sphereGeometry args={[R, 48, 48]} />
        <meshBasicMaterial
          color="#5db9f5"
          transparent
          opacity={0.1}
          side={BackSide}
          depthWrite={false}
        />
      </mesh>
      <Borders />
      <SelectedOutline />
      <CountryLabels countries={countries} />
    </group>
  );
}

function Scene() {
  return (
    <>
      <color attach="background" args={["#0a1a30"]} />
      <ambientLight intensity={0.95} color="#cfe4ff" />
      <hemisphereLight color="#b9d7ff" groundColor="#274b66" intensity={0.85} />
      <directionalLight position={[4.5, 2.2, 8]} intensity={2.5} color="#fff4e0" />
      <Stars radius={90} depth={40} count={2600} factor={3.2} saturation={0} fade speed={0.35} />
      <Suspense fallback={null}>
        <EarthGroup />
      </Suspense>
      <OrbitControls
        enablePan={false}
        enableDamping
        dampingFactor={0.08}
        rotateSpeed={0.55}
        minDistance={R * 1.3}
        maxDistance={R * 4.5}
        // Full 360° orbit: over the poles, under the globe, any side.
        minPolarAngle={0}
        maxPolarAngle={Math.PI}
      />
    </>
  );
}

function LoaderOverlay() {
  const { progress, active } = useProgress();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (active || progress < 100) return;
    const t = setTimeout(() => setGone(true), 350);
    return () => clearTimeout(t);
  }, [active, progress]);
  if (gone) return null;
  const pct = Math.max(6, Math.round(progress));
  return (
    <div
      className={`absolute inset-0 z-30 flex items-center justify-center bg-[radial-gradient(circle_at_50%_42%,#173a5e_0%,#0a1a30_58%,#061222_100%)] transition-opacity duration-500 ${
        !active && progress >= 100 ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
      role="status"
      aria-label={`Loading globe, ${pct} percent`}
    >
      <div className="text-center">
        <p className="font-mono text-2xl text-sky-100">{pct}%</p>
        <p className="mt-3 text-sm font-medium tracking-[0.22em] text-slate-100 uppercase">
          Loading Earth
        </p>
        <p className="mt-2 text-xs tracking-wide text-slate-400">
          Preparing the 3D globe
        </p>
      </div>
    </div>
  );
}

function SearchBox() {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = useSelectedCountry();

  // Shareable links: ?country=Nigeria opens focused on that country.
  useEffect(() => {
    const name = new URLSearchParams(window.location.search).get("country");
    if (!name) return;
    const hit = getWorldCountries().find(
      (c) => c.name.toLowerCase() === name.toLowerCase(),
    );
    if (hit) selectCountry({ id: hit.id, name: hit.name });
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (selected) url.searchParams.set("country", selected.name);
    else url.searchParams.delete("country");
    window.history.replaceState(null, "", url);
  }, [selected]);

  const randomCountry = () => {
    const all = getWorldCountries();
    const pick = all[Math.floor(Math.random() * all.length)];
    selectCountry({ id: pick.id, name: pick.name });
    setOpen(false);
  };
  const countries = useMemo(
    () =>
      [...getWorldCountries()].sort((a, b) => a.name.localeCompare(b.name)),
    [],
  );
  const matches = query.trim()
    ? countries
        .filter((c) => c.name.toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, 7)
    : [];

  return (
    <div className="absolute top-4 left-1/2 z-20 w-[min(22rem,calc(100vw-9rem))] -translate-x-1/2 sm:top-6">
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        placeholder="Search a country…"
        aria-label="Search a country"
        className="w-full rounded-full border border-white/15 bg-slate-950/70 px-4 py-2 pr-24 text-sm text-slate-100 placeholder:text-slate-400 shadow-lg backdrop-blur-md outline-none focus:border-sky-300/50"
      />
      <button
        type="button"
        onClick={randomCountry}
        className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded-full bg-sky-500/90 px-3 py-1 text-xs font-semibold text-white transition-colors hover:bg-sky-400"
      >
        🎲 Random
      </button>
      {open && matches.length > 0 ? (
        <ul className="mt-2 overflow-hidden rounded-2xl border border-white/10 bg-slate-950/90 shadow-xl backdrop-blur-xl">
          {matches.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="block w-full px-4 py-2 text-left text-sm text-slate-200 transition-colors hover:bg-white/10"
                onClick={() => {
                  selectCountry({ id: c.id, name: c.name });
                  setQuery("");
                  setOpen(false);
                }}
              >
                {c.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function GlobeExperience() {
  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#0a1a30]">
      <div className="absolute inset-0 touch-none select-none">
        <Canvas
          camera={{ position: [0, 0.35, 4.35], fov: 42, near: 0.1, far: 200 }}
          dpr={[1, 1.5]}
          gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
        >
          <Scene />
        </Canvas>
      </div>
      <LoaderOverlay />
      <SearchBox />
      <p className="pointer-events-none absolute top-4 right-4 z-20 text-[0.65rem] font-semibold tracking-[0.22em] text-sky-100/80 uppercase sm:top-6 sm:right-6">
        World Globe · IFE STACK
      </p>
      <FolderPanel />
    </main>
  );
}
