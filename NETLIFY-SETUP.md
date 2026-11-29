# Deploy SignSpeak to Netlify

This repository contains the existing SignSpeak source. It is a TanStack Start SSR application, not a static-only React export. Netlify officially supports TanStack Start through its Vite plugin.

## 1. Put the source in GitHub

1. Open the public repository: https://github.com/yesuratnamyesuratnam7-ai/SignSpeak
2. Download and extract `SignSpeak-Netlify-Source.zip`.
3. Upload the extracted files and folders to the repository root (the `app` folder must be directly at the repository root).
4. Commit the upload to the `main` branch.

## 2. Add the Netlify adapter

Open the repository in GitHub Codespaces or clone it locally. In a terminal:

```bash
cd app
bun add -d @netlify/vite-plugin-tanstack-start
```

In `app/vite.config.ts`, add this import with the other imports:

```ts
import netlify from "@netlify/vite-plugin-tanstack-start";
```

Then add `netlify(),` to the `plugins` array immediately after the existing `tanstackStart({ server: { entry: "server" } }),` entry.

Commit the changes, including the updated `app/package.json` and `app/bun.lock`.

## 3. Import the GitHub repository into Netlify

1. Visit https://app.netlify.com/ and choose **Add new project → Import an existing project**.
2. Connect GitHub and select `yesuratnamyesuratnam7-ai/SignSpeak`.
3. Set **Base directory** to `app`.
4. Set **Build command** to `bun run build`.
5. Set **Publish directory** to `dist/client` (relative to the `app` base directory).
6. Deploy.

If the build fails, copy the full deploy log so the error can be diagnosed. Do not replace the SSR setup with a static-only deploy.

## Prototype limitations

The current prototype includes browser camera preview, speech input/output, and manually selected sample phrases. Automatic AI-based ISL gesture recognition is not implemented. No database is required for the current prototype.
