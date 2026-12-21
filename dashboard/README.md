# Fleet dashboard

The [Next.js application](package.json) serves the dispatcher, driver and booking screens, staff tools and server-side integrations. Start with the [shared instructions](../AGENTS.md), [feature guide](../docs/handbook/features.md) and [architecture](../docs/handbook/architecture.md).

## Run locally

From this directory, install dependencies with `npm ci` and start the development server with `npm run dev`. Open [localhost:3000](http://localhost:3000). See [configuration](../docs/handbook/operations.md#configuration) for sign-in and integration credentials. Local requests can reach production services.

| Where | What to look for |
| --- | --- |
| [src/app/page.tsx](src/app/page.tsx) and [src/components/dashboard.tsx](src/components/dashboard.tsx) | Dispatcher sign-in, tabs and engine controls |
| [src/app](src/app/) and [src/app/api](src/app/api/) | App Router pages and HTTP handlers, described in the [API routes page](../docs/handbook/api-routes.md) |
| [src/proxy.ts](src/proxy.ts) | Dashboard API access checks |
| [src/lib/poll-schedule.ts](src/lib/poll-schedule.ts) and [assign cron](src/app/api/assign/cron/route.ts) | Dashboard refresh timing and server dispatch |
| [Full-time shift planning](src/app/api/ft-plan/) and [attendance](src/app/api/cham-cong/) | MISA shift imports and selected one-tap punches |
| [Pharmacy](src/app/pharmacy/) and [photo review](src/app/picture/) | Pharmacy operations, pricing, revenue and proof-of-delivery review |
| [src/lib](src/lib/) | Domain rules, external clients, workers and persistence |
| [scripts](scripts/) | Focused tests alongside operational scripts. Read headers before running. |
| [next.config.ts](next.config.ts) and [vercel.json](vercel.json) | Server packaging, region, branch behavior and scheduled work |

Run `npm run lint` and [focused checks](../docs/handbook/operations.md#tests) after changes. Always run `npm run build` here before pushing. The build fetches Inter through `next/font/google` and needs access to Google Fonts on a cold build. See [release and automation](../docs/handbook/operations.md#release-and-automation).
