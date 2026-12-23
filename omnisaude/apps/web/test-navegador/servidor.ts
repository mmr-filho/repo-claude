import { existsSync, createReadStream, statSync } from 'node:fs';
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Serve as telas como a Cloudflare na publicação: a exportação estática que o build:web copia para
 * apps/cloudflare/public/omnisaude, com o repasse de /omnisaude/api e de /omnisaude/socket.io (inclusive o upgrade do
 * WebSocket, que o cliente tenta antes do polling) para a API do teste. Mesma origem, porta livre.
 */
export const PUBLICO = fileURLToPath(new URL('../../cloudflare/public', import.meta.url));
const BASE = '/omnisaude';
const TIPOS: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

export interface Telas {
  /** Endereço das telas, sem a barra no fim (ex.: http://127.0.0.1:41234/omnisaude). */
  url: string;
  fechar(): Promise<void>;
}

/** O caminho da API para o pedido das telas, ou null quando é arquivo estático. */
function destinoNaApi(caminho: string): string | null {
  if (caminho.startsWith(`${BASE}/api/`) || caminho.startsWith(`${BASE}/socket.io`)) return caminho.slice(BASE.length);
  return null;
}

/** O arquivo da exportação para o caminho (com o .html e o index.html do trailingSlash), ou null. */
function arquivo(caminho: string): string | null {
  const rel = decodeURIComponent(caminho);
  for (const c of [rel, `${rel}.html`, join(rel, 'index.html')]) {
    const f = normalize(join(PUBLICO, c));
    if (!f.startsWith(PUBLICO + sep)) continue;
    if (existsSync(f) && statSync(f).isFile()) return f;
  }
  return null;
}

export async function servirTelas(apiUrl: string): Promise<Telas> {
  if (!existsSync(join(PUBLICO, BASE, 'login', 'index.html'))) throw new Error(`As telas não foram geradas em ${PUBLICO}: rode npm run build:web -w @omnisaude/cloudflare (ou npm run test:navegador).`);
  const api = new URL(apiUrl.replace('[::1]', '127.0.0.1'));
  const sockets = new Set<Socket>();

  const servidor: Server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? '/', 'http://telas');
    const naApi = destinoNaApi(url.pathname);
    if (naApi) {
      const p = request({ host: api.hostname, port: api.port, path: naApi + url.search, method: req.method, headers: { ...req.headers, host: api.host } }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      p.on('error', () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(p);
      return;
    }
    const f = url.pathname.startsWith(`${BASE}/`) || url.pathname === BASE ? arquivo(url.pathname) : null;
    if (!f) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('404');
      return;
    }
    res.writeHead(200, { 'content-type': TIPOS[extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    createReadStream(f).pipe(res);
  });

  // O WebSocket do Socket.IO: repassa o pedido de upgrade como veio (com o caminho sem o prefixo) e liga os dois lados.
  servidor.on('upgrade', (req: IncomingMessage, cliente: Socket, cabeca: Buffer) => {
    const url = new URL(req.url ?? '/', 'http://telas');
    const naApi = destinoNaApi(url.pathname);
    if (!naApi) {
      cliente.destroy();
      return;
    }
    const alvo = connect(Number(api.port), api.hostname, () => {
      const linhas = [`${req.method} ${naApi}${url.search} HTTP/${req.httpVersion}`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const nome = req.rawHeaders[i]!;
        linhas.push(`${nome}: ${nome.toLowerCase() === 'host' ? api.host : req.rawHeaders[i + 1]}`);
      }
      alvo.write(`${linhas.join('\r\n')}\r\n\r\n`);
      if (cabeca.length) alvo.write(cabeca);
      alvo.pipe(cliente);
      cliente.pipe(alvo);
    });
    for (const s of [alvo, cliente]) {
      sockets.add(s);
      s.on('error', () => {
        alvo.destroy();
        cliente.destroy();
      });
      s.on('close', () => sockets.delete(s));
    }
  });
  servidor.on('connection', (s: Socket) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });

  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok));
  const { port } = servidor.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}${BASE}`,
    fechar: () =>
      new Promise<void>((ok) => {
        for (const s of sockets) s.destroy();
        servidor.close(() => ok());
      }),
  };
}
