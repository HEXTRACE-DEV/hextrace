# Web

The site at [hextrace.dev](https://hextrace.dev). Next.js 16 with the App Router, React 19 and viem. There is no UI library and
no wallet kit; styles are plain CSS files in `src/app`.

```bash
npm ci
cp .env.example .env.local
npm run dev        # http://localhost:5900
```

Contract addresses come from `../contracts/deployments/196.json`. Lists, charts and pictures come from two services that
are not in this repository, so without them the pages open but stay empty.

| Path | |
| --- | --- |
| `src/app` | Routes and styles. `api/` is the only door the browser uses |
| `src/components` | Pages and their parts |
| `src/lib/shared` | Pure functions: building a launch, a swap, an affiliate signature or a bridge order |
| `src/docs` | The text of hextrace.dev/docs |
