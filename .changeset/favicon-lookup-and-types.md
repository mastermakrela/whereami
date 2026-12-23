---
"vite-plugin-whereami": patch
---

The plugin now tints the favicon your `index.html` links from `public/` (such as `/vite.svg`) instead of replacing it with a letter icon, respects Vite's `publicDir`, `envDir` and relative `base`, never fails a SvelteKit page over an unreadable favicon, prefixes only the page's own title, and ships correct types for CommonJS and `node10` consumers.
