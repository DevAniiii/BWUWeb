/**
 * Tailwind CSS v4 is configured CSS-first: there is no `tailwind.config.js`.
 * The design tokens live in `app/globals.css` under `@theme`, and this plugin
 * only needs to know how to run.
 */
const config = {
  plugins: {
    "@tailwindcss/postcss": {},
  },
};

export default config;
