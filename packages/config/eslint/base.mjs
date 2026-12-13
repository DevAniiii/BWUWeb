// @ts-check
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

/**
 * Base flat ESLint configuration shared by every workspace package.
 *
 * Type-aware linting is enabled through `projectService`, which lets ESLint find
 * the nearest tsconfig for each file without hand-maintaining `project` lists.
 *
 * The `no-unsafe-*` family is intentionally disabled: Mongoose documents and
 * Express request bodies are structurally `any` through library typings, so the
 * rules fire overwhelmingly on library boundaries rather than on our code.
 * Type safety at those boundaries is enforced instead by Zod parsing and by the
 * `@ams/contracts` schemas, which is a stronger guarantee than lint rules.
 */
export const baseConfig = tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/coverage/**",
      "**/node_modules/**",
      "**/*.config.{js,mjs,cjs,ts}",
      "**/next-env.d.ts",
      "**/playwright-report/**",
      "**/test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: process.cwd(),
      },
    },
    rules: {
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true, allowNullish: true },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-empty-object-type": ["error", { allowInterfaces: "with-single-extends" }],
      "@typescript-eslint/require-await": "off",
      "no-console": ["error", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-implicit-coercion": ["error", { boolean: false }],
      "prefer-const": "error",
      "object-shorthand": ["error", "properties"],
    },
  },
  {
    /**
     * Test files assert on mocked method references — `expect(Model.find).toHaveBeenCalled()`
     * — which is the idiomatic way to test a service that depends on a model. The rule
     * exists to catch a method losing its `this` when detached from its object; a Vitest
     * mock has no `this` to lose, so the rule produces noise rather than safety here.
     */
    files: ["**/*.test.ts", "**/*.test.tsx", "**/*.spec.ts", "**/*.integration.test.ts", "**/testing/**/*.ts"],
    rules: {
      "@typescript-eslint/unbound-method": "off",
    },
  },
  prettier,
);

export default baseConfig;
