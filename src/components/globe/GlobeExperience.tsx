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
import { CONTINENTS, continentSlugForCountry } from "@/data/continents";
import { getLocalCountryKnowledge } from "@/data/countryKnowledge";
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

function ContinentHighlight({ slug }: { slug: string | null }) {
  const geometry = useMemo(() => {
    if (!slug) return null;
    const positions: number[] = [];
    for (const country of getWorldCountries()) {
      if (continentSlugForCountry(country.id, country.name) !== slug) continue;
      for (const ring of country.rings) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lng1, lat1] = ring[i];
          const [lng2, lat2] = ring[i + 1];
          if (Math.abs(lng2 - lng1) > 180) continue;
          positions.push(
            ...latLngToCartesian(lat1, lng1, R * 1.006),
            ...latLngToCartesian(lat2, lng2, R * 1.006),
          );
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(positions, 3));
    return g;
  }, [slug]);
  if (!geometry) return null;
  return (
    <lineSegments geometry={geometry} raycast={() => {}}>
      <lineBasicMaterial color="#2dd4bf" transparent opacity={0.9} />
    </lineSegments>
  );
}

function centroidOf(id: string): Vector3 | null {
  const c = getCountryById(id);
  if (!c) return null;
  const lat = (c.bbox.minLat + c.bbox.maxLat) / 2;
  const lng = c.bbox.crossesAntimeridian
    ? c.bbox.minLng
    : (c.bbox.minLng + c.bbox.maxLng) / 2;
  const [x, y, z] = latLngToCartesian(lat, lng, R * 1.01);
  return new Vector3(x, y, z);
}

/** Capital-area pins (country centroids) — glow stronger at night. */
function CapitalPins({ night }: { night: boolean }) {
  const geometry = useMemo(() => {
    const positions: number[] = [];
    for (const c of getWorldCountries()) {
      const v = centroidOf(c.id);
      if (v) positions.push(v.x, v.y, v.z);
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(positions, 3));
    return g;
  }, []);
  return (
    <points geometry={geometry} raycast={() => {}}>
      <pointsMaterial
        color={night ? "#ffb347" : "#ffd166"}
        size={night ? 0.045 : 0.028}
        sizeAttenuation
        transparent
        opacity={night ? 0.95 : 0.75}
        depthWrite={false}
      />
    </points>
  );
}

const HUB_NAMES = ["Nigeria", "United States of America", "United Kingdom", "Brazil", "Japan", "Australia"];

/** Flight arcs from the selected country to major hubs. */
function FlightArcs() {
  const selected = useSelectedCountry();
  const geometry = useMemo(() => {
    if (!selected) return null;
    const from = centroidOf(selected.id);
    if (!from) return null;
    const positions: number[] = [];
    for (const name of HUB_NAMES) {
      const hub = getWorldCountries().find((c) => c.name === name);
      if (!hub || hub.id === selected.id) continue;
      const to = centroidOf(hub.id);
      if (!to) continue;
      const mid = from.clone().add(to).multiplyScalar(0.5);
      const lift = 1 + from.distanceTo(to) / (R * 4);
      mid.normalize().multiplyScalar(R * lift);
      let prev = from.clone();
      for (let i = 1; i <= 40; i++) {
        const t = i / 40;
        const a = from.clone().lerp(mid, t);
        const b = mid.clone().lerp(to, t);
        const point = a.lerp(b, t);
        positions.push(prev.x, prev.y, prev.z, point.x, point.y, point.z);
        prev = point;
      }
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(positions, 3));
    return g;
  }, [selected]);
  if (!geometry) return null;
  return (
    <lineSegments geometry={geometry} raycast={() => {}}>
      <lineBasicMaterial color="#f59e0b" transparent opacity={0.75} />
    </lineSegments>
  );
}

/** Live layer: ISS position + recent earthquakes (public APIs, CORS-open). */
function LiveLayer({ on }: { on: boolean }) {
  const [quakes, setQuakes] = useState<number[]>([]);
  const [iss, setIss] = useState<[number, number, number] | null>(null);

  useEffect(() => {
    if (!on) return;
    let alive = true;
    fetch("https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson")
      .then((r) => r.json())
      .then((data) => {
        if (!alive) return;
        const positions: number[] = [];
        for (const f of data.features ?? []) {
          const [lng, lat] = f.geometry.coordinates;
          positions.push(...latLngToCartesian(lat, lng, R * 1.015));
        }
        setQuakes(positions);
      })
      .catch(() => {});
    const loadIss = () => {
      fetch("https://api.wheretheiss.at/v1/satellites/25544")
        .then((r) => r.json())
        .then((d) => {
          if (alive) setIss(latLngToCartesian(d.latitude, d.longitude, R * 1.12));
        })
        .catch(() => {});
    };
    loadIss();
    const timer = setInterval(loadIss, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [on]);

  const quakeGeometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(quakes, 3));
    return g;
  }, [quakes]);

  if (!on) return null;
  return (
    <group>
      {quakes.length > 0 ? (
        <points geometry={quakeGeometry} raycast={() => {}}>
          <pointsMaterial color="#ef4444" size={0.05} sizeAttenuation transparent opacity={0.9} depthWrite={false} />
        </points>
      ) : null}
      {iss ? (
        <mesh position={iss} raycast={() => {}}>
          <sphereGeometry args={[0.035, 16, 16]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
      ) : null}
    </group>
  );
}

interface GlobeModes {
  night: boolean;
  continent: string | null;
  quizTarget: { id: string; name: string } | null;
  onQuizPick: (hit: { id: string; name: string } | null) => void;
  compareMode: boolean;
  onComparePick: (hit: { id: string; name: string }) => void;
  live: boolean;
}

function EarthGroup({ modes }: { modes: GlobeModes }) {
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
    if (modes.quizTarget) {
      modes.onQuizPick(hit);
      return;
    }
    if (modes.compareMode && hit) {
      modes.onComparePick(hit);
      return;
    }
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
          emissive={modes.night ? "#1a0f2e" : "#123a52"}
          emissiveIntensity={modes.night ? 0.25 : 0.42}
          color={modes.night ? "#5a6b8a" : "#ffffff"}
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
      <ContinentHighlight slug={modes.continent} />
      <CapitalPins night={modes.night} />
      <FlightArcs />
      <LiveLayer on={modes.live} />
      <SelectedOutline />
      <CountryLabels countries={countries} />
    </group>
  );
}

function Scene({ modes }: { modes: GlobeModes }) {
  return (
    <>
      <color attach="background" args={[modes.night ? "#040914" : "#0a1a30"]} />
      <ambientLight intensity={modes.night ? 0.35 : 0.95} color="#cfe4ff" />
      <hemisphereLight color="#b9d7ff" groundColor="#274b66" intensity={modes.night ? 0.3 : 0.85} />
      <directionalLight position={[4.5, 2.2, 8]} intensity={modes.night ? 0.7 : 2.5} color="#fff4e0" />
      <Stars radius={90} depth={40} count={2600} factor={3.2} saturation={0} fade speed={0.35} />
      <Suspense fallback={null}>
        <EarthGroup modes={modes} />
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
  const [night, setNight] = useState(false);
  const [continent, setContinent] = useState<string | null>(null);
  const [quizTarget, setQuizTarget] = useState<{ id: string; name: string } | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const [quizRound, setQuizRound] = useState(0);
  const [quizMsg, setQuizMsg] = useState("");
  const [compareMode, setCompareMode] = useState(false);
  const [compare, setCompare] = useState<{ id: string; name: string }[]>([]);
  const [live, setLive] = useState(false);
  const selected = useSelectedCountry();

  const startQuizRound = () => {
    const all = getWorldCountries().filter((c) => getLocalCountryKnowledge(c.id));
    const pick = all[Math.floor(Math.random() * all.length)];
    setQuizTarget({ id: pick.id, name: pick.name });
    setQuizMsg("");
  };

  const modes: GlobeModes = {
    night,
    continent,
    live,
    quizTarget,
    compareMode,
    onQuizPick: (hit) => {
      if (!quizTarget) return;
      if (hit && hit.id === quizTarget.id) {
        setQuizScore((v) => v + 1);
        setQuizRound((v) => v + 1);
        setQuizMsg(`✅ Correct — that is ${quizTarget.name}!`);
        selectCountry(quizTarget);
        setTimeout(startQuizRound, 1600);
      } else {
        setQuizMsg(hit ? `❌ That's ${hit.name}. Try again!` : "🌊 That's ocean. Try again!");
      }
    },
    onComparePick: (hit) => {
      setCompare((prev) => {
        if (prev.some((c) => c.id === hit.id)) return prev;
        return [...prev.slice(-1), hit];
      });
    },
  };

  const knowledge = selected ? getLocalCountryKnowledge(selected.id) : null;
  const selectedCountry = selected ? getCountryById(selected.id) : null;
  const approxTime = (() => {
    if (!selectedCountry) return null;
    const lng = (selectedCountry.bbox.minLng + selectedCountry.bbox.maxLng) / 2;
    const offset = Math.round(lng / 15);
    const now = new Date(Date.now() + offset * 3600_000);
    return now.toUTCString().slice(17, 22);
  })();

  const btn =
    "rounded-full border border-white/15 bg-slate-950/70 px-3 py-1.5 text-xs font-semibold text-slate-100 shadow-lg backdrop-blur-md transition-colors hover:border-sky-300/40";
  const btnActive = "border-sky-300/70 bg-sky-600/80 text-white";

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[#0a1a30]">
      <div className="absolute inset-0 touch-none select-none">
        <Canvas
          camera={{ position: [0, 0.35, 4.35], fov: 42, near: 0.1, far: 200 }}
          dpr={[1, 1.5]}
          gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }}
        >
          <Scene modes={modes} />
        </Canvas>
      </div>
      <LoaderOverlay />
      <SearchBox />
      <p className="pointer-events-none absolute top-4 right-4 z-20 text-[0.65rem] font-semibold tracking-[0.22em] text-sky-100/80 uppercase sm:top-6 sm:right-6">
        World Globe · IFE STACK
      </p>

      {/* Toolbar */}
      <div className="absolute bottom-16 left-3 z-20 flex max-w-[calc(100vw-1.5rem)] flex-wrap gap-2 sm:bottom-6 sm:left-6">
        <button type="button" className={`${btn} ${night ? btnActive : ""}`} onClick={() => setNight((v) => !v)}>
          {night ? "☀️ Day" : "🌙 Night lights"}
        </button>
        <button
          type="button"
          className={`${btn} ${quizTarget ? btnActive : ""}`}
          onClick={() => {
            if (quizTarget) {
              setQuizTarget(null);
              setQuizMsg("");
            } else {
              setQuizScore(0);
              setQuizRound(0);
              startQuizRound();
            }
          }}
        >
          🧠 {quizTarget ? "Stop quiz" : "Quiz mode"}
        </button>
        <button
          type="button"
          className={`${btn} ${compareMode ? btnActive : ""}`}
          onClick={() => {
            setCompareMode((v) => !v);
            setCompare([]);
          }}
        >
          ⚖️ Compare
        </button>
        <select
          value={continent ?? ""}
          onChange={(e) => setContinent(e.target.value || null)}
          aria-label="Highlight a continent"
          className={`${btn} appearance-none`}
        >
          <option value="">🌍 Continent</option>
          {CONTINENTS.map((c) => (
            <option key={c.slug} value={c.slug} className="bg-slate-900">
              {c.name}
            </option>
          ))}
        </select>
        <button type="button" className={`${btn} ${live ? btnActive : ""}`} onClick={() => setLive((v) => !v)}>
          🛰️ Live ISS + quakes
        </button>
      </div>

      {quizTarget ? (
        <div className="absolute top-20 left-1/2 z-20 -translate-x-1/2 rounded-2xl border border-amber-300/30 bg-slate-950/85 px-5 py-3 text-center shadow-xl backdrop-blur-xl">
          <p className="text-sm text-slate-200">
            🎯 Find: <strong className="text-amber-300">{quizTarget.name}</strong>
            <span className="ml-3 text-xs text-slate-400">
              Score {quizScore}/{quizRound}
            </span>
          </p>
          {quizMsg ? <p className="mt-1 text-xs text-slate-300">{quizMsg}</p> : null}
        </div>
      ) : null}

      {compareMode ? (
        <div className="absolute bottom-28 left-1/2 z-20 w-[min(30rem,calc(100vw-2rem))] -translate-x-1/2 rounded-2xl border border-white/10 bg-slate-950/85 px-5 py-3 shadow-xl backdrop-blur-xl sm:bottom-24">
          {compare.length < 2 ? (
            <p className="text-center text-sm text-slate-200">
              ⚖️ Click {compare.length === 0 ? "two countries" : "one more country"} to compare
              {compare[0] ? ` — first pick: ${compare[0].name}` : ""}
            </p>
          ) : (
            <>
            <div className="grid grid-cols-2 gap-4 text-center">
              {compare.map((c) => {
                const k = getLocalCountryKnowledge(c.id);
                return (
                  <div key={c.id}>
                    <p className="font-semibold text-sky-200">{c.name}</p>
                    <p className="mt-1 text-xs text-slate-300">Capital: {k?.capital ?? "—"}</p>
                    <p className="text-xs text-slate-300">
                      Population: {k?.population ? k.population.toLocaleString() : "—"}
                    </p>
                    <p className="text-xs text-slate-300">
                      Area: {k?.area ? `${k.area.toLocaleString()} km²` : "—"}
                    </p>
                  </div>
                );
              })}
            </div>
            {(() => {
              const a = centroidOf(compare[0].id);
              const b = centroidOf(compare[1].id);
              if (!a || !b) return null;
              const angle = a.angleTo(b);
              const km = Math.round(angle * 6371);
              const hours = km / 850;
              return (
                <p className="mt-3 text-center text-sm text-amber-200">
                  📏 {km.toLocaleString()} km apart · ✈️ ~{hours.toFixed(1)}h flight
                </p>
              );
            })()}
            </>
          )}
        </div>
      ) : null}

      {selected && knowledge?.capital && !quizTarget ? (
        <p className="pointer-events-none absolute right-3 bottom-16 z-10 rounded-full border border-white/10 bg-slate-950/60 px-4 py-2 text-xs text-slate-200 backdrop-blur-sm sm:right-6 sm:bottom-6">
          📍 {knowledge.capital}
          {approxTime ? ` · approx. ${approxTime} local` : ""}
        </p>
      ) : null}

      <FolderPanel />
    </main>
  );
}
