/** Starter files for a new repository. They are left uncommitted, for the user to review and publish. */
export const TEMPLATES: Record<string, { label: string; files: Record<string, string> }> = {
  static: {
    label: "Static site (HTML, CSS, JS)",
    files: {
      ".gitignore": "node_modules/\n.DS_Store\n",
      "index.html": "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>App</title>\n    <link rel=\"stylesheet\" href=\"style.css\" />\n  </head>\n  <body>\n    <h1>Hello</h1>\n    <script type=\"module\" src=\"main.js\"></script>\n  </body>\n</html>\n",
      "style.css": "body {\n  font-family: system-ui, sans-serif;\n  margin: 2rem;\n}\n",
      "main.js": "console.log(\"Ready\");\n",
    },
  },
  react: {
    label: "React + Vite (TypeScript)",
    files: {
      ".gitignore": "node_modules/\ndist/\n.env\n",
      "package.json": "{\n  \"name\": \"app\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {\n    \"dev\": \"vite\",\n    \"build\": \"tsc && vite build\"\n  },\n  \"dependencies\": {\n    \"react\": \"^19.3.0\",\n    \"react-dom\": \"^19.3.0\"\n  },\n  \"devDependencies\": {\n    \"@types/react\": \"^19.3.0\",\n    \"@types/react-dom\": \"^19.3.0\",\n    \"@vitejs/plugin-react\": \"^6.4.0\",\n    \"typescript\": \"^5.9.0\",\n    \"vite\": \"^8.4.0\"\n  }\n}\n",
      "tsconfig.json": "{\n  \"compilerOptions\": {\n    \"target\": \"es2022\",\n    \"lib\": [\n      \"es2022\",\n      \"dom\"\n    ],\n    \"module\": \"esnext\",\n    \"moduleResolution\": \"bundler\",\n    \"jsx\": \"react-jsx\",\n    \"strict\": true,\n    \"noEmit\": true,\n    \"skipLibCheck\": true,\n    \"types\": [\n      \"vite/client\"\n    ]\n  },\n  \"include\": [\n    \"src\"\n  ]\n}\n",
      "vite.config.ts": "import react from \"@vitejs/plugin-react\";\nimport { defineConfig } from \"vite\";\n\nexport default defineConfig({ plugins: [react()] });\n",
      "index.html": "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"utf-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n    <title>App</title>\n  </head>\n  <body>\n    <div id=\"root\"></div>\n    <script type=\"module\" src=\"/src/main.tsx\"></script>\n  </body>\n</html>\n",
      "src/main.tsx": "import { createRoot } from \"react-dom/client\";\n\nimport { App } from \"./App\";\n\ncreateRoot(document.getElementById(\"root\")!).render(<App />);\n",
      "src/App.tsx": "export function App() {\n  return <h1>Hello</h1>;\n}\n",
    },
  },
  next: {
    label: "Next.js (TypeScript)",
    files: {
      ".gitignore": "node_modules/\n.next/\n.env\nnext-env.d.ts\n",
      "package.json": "{\n  \"name\": \"app\",\n  \"private\": true,\n  \"scripts\": {\n    \"dev\": \"next dev\",\n    \"build\": \"next build\",\n    \"start\": \"next start\"\n  },\n  \"dependencies\": {\n    \"next\": \"^16.5.0\",\n    \"react\": \"^19.3.0\",\n    \"react-dom\": \"^19.3.0\"\n  },\n  \"devDependencies\": {\n    \"@types/node\": \"^26.0.0\",\n    \"@types/react\": \"^19.3.0\",\n    \"@types/react-dom\": \"^19.3.0\",\n    \"typescript\": \"^5.9.0\"\n  }\n}\n",
      "app/layout.tsx": "export const metadata = { title: \"App\" };\n\nexport default function RootLayout({ children }: { children: React.ReactNode }) {\n  return (\n    <html lang=\"en\">\n      <body>{children}</body>\n    </html>\n  );\n}\n",
      "app/page.tsx": "export default function Home() {\n  return <h1>Hello</h1>;\n}\n",
    },
  },
  express: {
    label: "Express API (TypeScript)",
    files: {
      ".gitignore": "node_modules/\ndist/\n.env\n",
      "package.json": "{\n  \"name\": \"app\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {\n    \"dev\": \"tsx watch src/server.ts\",\n    \"build\": \"tsc\",\n    \"start\": \"node dist/server.js\"\n  },\n  \"dependencies\": {\n    \"express\": \"^5.3.0\"\n  },\n  \"devDependencies\": {\n    \"@types/express\": \"^5.0.0\",\n    \"@types/node\": \"^26.0.0\",\n    \"tsx\": \"^4.23.0\",\n    \"typescript\": \"^5.9.0\"\n  }\n}\n",
      "tsconfig.json": "{\n  \"compilerOptions\": {\n    \"target\": \"es2022\",\n    \"module\": \"nodenext\",\n    \"rootDir\": \"src\",\n    \"outDir\": \"dist\",\n    \"strict\": true,\n    \"skipLibCheck\": true,\n    \"types\": [\n      \"node\"\n    ]\n  },\n  \"include\": [\n    \"src\"\n  ]\n}\n",
      "src/server.ts": "import express from \"express\";\n\nconst app = express();\napp.use(express.json());\napp.get(\"/\", (_request, response) => response.json({ ok: true }));\napp.listen(Number(process.env.PORT ?? 3000));\n",
    },
  },
  fastapi: {
    label: "FastAPI (Python)",
    files: {
      ".gitignore": "__pycache__/\n.venv/\n.env\n",
      "requirements.txt": "fastapi[standard]\n",
      "main.py": "from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get(\"/\")\ndef root():\n    return {\"ok\": True}\n",
    },
  },
};
