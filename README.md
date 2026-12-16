# World Globe — Interactive 3D Earth

An interactive 3D globe built by **IFE STACK**: drag to rotate the planet,
click any country (or search for it) and the globe flies it to the front,
opens its folder — World → continent → country — and shows its flag,
capital, population, area and story.

**Live:** https://map-website-gold.vercel.app

## Built with

- Next.js + React + TypeScript
- Three.js via React Three Fiber / drei
- world-atlas country geometry (borders, labels, click lookup)
- Supabase for country knowledge, with graceful empty/error states
- Tailwind CSS, Framer Motion

## Highlights

- Bright, readable Earth with atmosphere glow and starfield
- Canvas-sprite country labels with zoom-based density culling
- Click raycast → lat/lng → point-in-polygon country lookup
- Search-to-focus, folder explorer with breadcrumbs and keyboard support
- Mobile bottom-sheet panel, loading/error/empty states throughout

## Run locally

```bash
npm install
npm run dev
```

Country data reads `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_ANON_KEY` (see `.env.example`); without them the
globe and folders still work and panels show a friendly empty state.
