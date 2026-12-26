import JSZip from 'jszip';
import type { IngestResult, SkippedEntry } from '../types/scanner';
import { ingestRawMap } from '../scanner/ingest';
import { safeDownloadBlob } from '../utils/safeBrowser';

export interface SampleProject {
  id: string;
  name: string;
  stack: string;
  summary: string;
  rawFiles: Record<string, string>;
  skipped: SkippedEntry[];
}

export const SAMPLE_PROJECTS: SampleProject[] = [
  {
    id: 'vibeshop-api',
    name: 'VibeShop Checkout',
    stack: 'Express · React · TS',
    summary: 'Express + React checkout hiding missing keys, shared cart global, retry storms, and hardcoded dates.',
    skipped: [
      { path: 'node_modules/', reason: 'ignored_dir', detail: 'Vendor or build folder (node_modules)' },
      { path: 'public/banner.png', reason: 'binary', detail: 'Binary asset (.png)' },
    ],
    rawFiles: {
      'package.json': JSON.stringify({
        name: 'vibeshop-checkout',
        version: '1.0.0',
        scripts: { dev: 'tsx server.ts' },
        dependencies: {
          express: '^4.21.0',
          cors: '^2.8.5',
          react: '^19.0.0',
          'react-dom': '^19.0.0',
        },
      }, null, 2),
      '.env.example': 'PORT=4000\n',
      'server.ts': `import express from 'express';
import cors from 'cors';
import Stripe from 'stripe';

const app = express();
app.use(cors());
app.use(express.json());

// Shared mutable global across concurrent requests
let currentUserCart: { userId: string; total: number } | null = null;
const orderHistory: Record<string, unknown>[] = [];
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '');
const promoCutoff = new Date('2026-12-31');

app.get('/api/products', async (req, res) => {
  const response = await fetch('https://catalog.example.com/v2/items');
  const data = await response.json();
  res.json({ items: data, promoActive: Date.now() < promoCutoff.getTime() });
});

app.post('/api/checkout', async (req, res) => {
  currentUserCart = req.body;
  const enriched = [];
  for (const item of req.body.items || []) {
    const detail = await fetch(\`https://inventory.example.com/\${item.id}\`);
    enriched.push(await detail.json());
  }

  let success = false;
  while (!success) {
    try {
      const charge = await fetch('https://api.stripe.com/v1/charges', { method: 'POST' });
      if (charge.ok) success = true;
    } catch {
      // retry immediately
    }
  }

  orderHistory.push({ user: currentUserCart, enriched, at: Date.now() });
  res.json({ ok: true, db: process.env.DATABASE_URL });
});

app.listen(4000, () => console.log('VibeShop API listening on 4000'));
`,
      'src/CheckoutPage.tsx': `import React, { useEffect, useState } from 'react';

const EXPORT_DIR = 'C:\\\\Users\\\\alex\\\\Desktop\\\\vibeshop-receipts';

export function CheckoutPage() {
  const [items, setItems] = useState([]);
  const [secondsOpen, setSecondsOpen] = useState(0);

  useEffect(() => {
    fetch('http://localhost:4000/api/products')
      .then((r) => r.json())
      .then(setItems);
  });

  useEffect(() => {
    setInterval(() => {
      setSecondsOpen((s) => s + 1);
    }, 1000);
  }, []);

  const readSaved = () => JSON.parse(localStorage.getItem('cart') || '{}');

  return (
    <div>
      <h1>Checkout ({items.length})</h1>
      <p>Session open: {secondsOpen}s · Export: {EXPORT_DIR}</p>
      <p>Public key leak check: {import.meta.env.VITE_ADMIN_API_KEY}</p>
      <button onClick={readSaved}>Restore cart</button>
    </div>
  );
}
`,
      'src/__tests__/checkout.test.ts': `import { expect, test } from 'vitest';

test('dev endpoint responds locally', async () => {
  const res = await fetch('http://localhost:4000/api/products');
  expect(res.status).toBe(200);
});
`,
    },
  },
  {
    id: 'studybuddy-ai',
    name: 'StudyBuddy FastAPI',
    stack: 'Python · FastAPI · React',
    summary: 'Python AI notes app with missing deps, bundled .env, local path, and uncapped LLM call.',
    skipped: [
      { path: '__pycache__/', reason: 'ignored_dir', detail: 'Vendor or build folder (__pycache__)' },
      { path: '.venv/', reason: 'ignored_dir', detail: 'Vendor or build folder (.venv)' },
    ],
    rawFiles: {
      'requirements.txt': 'fastapi==0.115.0\nuvicorn==0.30.0\n',
      '.env': 'OPENAI_API_KEY=sk-demo99281726354499112233\nDATABASE_URL=postgres://user:pass@localhost/study\n',
      'main.py': `import os
import requests
from fastapi import FastAPI
from google import genai

app = FastAPI()
session_logs = []
client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
DATA_FILE = "/Users/maya/Downloads/syllabus_2026.pdf"

@app.get("/api/health")
def health():
    return {"ok": True}

@app.post("/api/summarize")
def summarize(prompt: str):
    ext = requests.get("https://wiki.example.com/context?q=" + prompt)
    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt + ext.text
    )
    session_logs.append({"prompt": prompt, "reply": response.text})
    return {"summary": response.text}
`,
      'web/src/App.tsx': `import { useEffect, useState } from 'react';

export default function App() {
  const [status, setStatus] = useState('checking');

  useEffect(() => {
    fetch('http://localhost:8000/api/health')
      .then((r) => r.json())
      .then((d) => setStatus(d.ok ? 'ready' : 'error'));

    window.addEventListener('resize', () => {
      console.log(window.innerWidth);
    });
  }, []);

  return <main>StudyBuddy status: {status}</main>;
}
`,
    },
  },
  {
    id: 'clean-starter',
    name: 'CleanStarter Reference',
    stack: 'TS · React · Vite',
    summary: 'Clean baseline project with proper .env.example, Node pin, timeouts, and safe cleanups.',
    skipped: [
      { path: 'package-lock.json', reason: 'lockfile', detail: 'Lockfile or OS metadata file' },
    ],
    rawFiles: {
      'package.json': JSON.stringify({
        name: 'clean-starter',
        version: '1.0.0',
        engines: { node: '>=20.0.0' },
        scripts: { dev: 'vite', build: 'vite build', start: 'node server.js' },
        dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' },
      }, null, 2),
      '.gitignore': '.env\n.env.*\n!.env.example\nnode_modules/\ndist/\n',
      '.env.example': 'VITE_PUBLIC_API_URL=https://api.example.com\n',
      'src/types.ts': `export interface LoginCredentials {
  email: string;
  password: string;
}
`,
      'src/App.tsx': `import { useEffect, useState } from 'react';

const API_URL = import.meta.env.VITE_PUBLIC_API_URL || 'http://localhost:3000';

// Documentation comment: process.env.IGNORED_IN_COMMENT and C:\\Users\\doc\\demo
export function App() {
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetch(\`\${API_URL}/items\`, {
      signal: AbortSignal.timeout(8000),
    })
      .then((res) => {
        if (!res.ok) throw new Error('Request failed');
        return res.json();
      })
      .then((data) => {
        try {
          const parsed = typeof data === 'string' ? JSON.parse(data) : data;
          setItems(Array.isArray(parsed) ? parsed : []);
        } catch {
          setItems([]);
        }
      })
      .catch(() => setItems([]));

    return () => controller.abort();
  }, []);

  return <div>Loaded {items.length} items safely.</div>;
}
`,
    },
  },
];

export function sampleToIngestResult(sample: SampleProject): IngestResult {
  return ingestRawMap(sample.name, 'Built-in sample', sample.rawFiles, sample.skipped);
}

export async function downloadSampleAsZip(sample: SampleProject): Promise<void> {
  try {
    const zip = new JSZip();
    for (const [path, content] of Object.entries(sample.rawFiles)) {
      zip.file(path, content);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    safeDownloadBlob(`${sample.id}.zip`, blob);
  } catch {
    // Fail gracefully without crashing UI
  }
}
