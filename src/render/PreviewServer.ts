import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http';
import type { AddressInfo } from 'node:net';
import { PreviewEndpoints } from '../tui-bridge/TuiBridgeServer.js';
import { SERVICE_DEFAULTS } from '../constants/index.js';
import { ServerError } from '../errors/ServerError.js';
import { allowedHostsFor, rejectForeignRequest } from '../security/LocalRequestGuard.js';
const LOOPBACK_ONLY = allowedHostsFor('127.0.0.1');
interface PreviewServerOptions { galleryDir?: string; }
interface VersionedIteration { version: number; code: string; timestamp?: string; }
export class PreviewServer {
  private readonly endpoints: PreviewEndpoints;
  private server: Server | null = null;
  private readonly defaultPort: number;
  constructor(options: PreviewServerOptions | string | null = null) {
    const opts = typeof options === 'string' ? { galleryDir: options } : (options || {});
    this.defaultPort = SERVICE_DEFAULTS.PREVIEW_PORT;
    this.endpoints = new PreviewEndpoints({ galleryDir: opts.galleryDir ?? null });
  }
  async start(port: number = this.defaultPort): Promise<boolean> {
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new ServerError(`Invalid port number: ${port}`, { port });
    }
    if (this.server) { throw new ServerError('Server is already running'); }
    this.server = createServer((req, res) => { void this.handleRequest(req, res); });
    await new Promise<void>((resolve, reject) => {
      this.server!
        .on('error', (error: Error & { code?: string }) => {
          this.server = null;
          if (error.code === 'EADDRINUSE') {
            reject(new ServerError(`Port ${port} is already in use`, { port, cause: error }));
          } else {
            reject(new ServerError(`Server error: ${error.message}`, { port, cause: error }));
          }
        })
        .on('listening', () => { resolve(); });
      this.server!.listen(port, '127.0.0.1');
    });
    return true;
  }
  getPort(): number | null {
    const address = this.server?.address();
    return address && typeof address === 'object' ? (address as AddressInfo).port : null;
  }
  async stop(): Promise<boolean> {
    if (!this.server) {
      this.shutdownEndpoints();
      return false;
    }
    await new Promise<void>((resolve) => { this.server!.close(() => { resolve(); }); });
    this.server = null;
    this.shutdownEndpoints();
    return true;
  }
  private endpointsShutdown = false;
  private shutdownEndpoints(): void {
    if (this.endpointsShutdown) return;
    this.endpointsShutdown = true;
    this.endpoints.shutdown();
  }
  serveSketch(code: string | null): void { this.endpoints.serveSketch(code); }
  setVersionCode(version: number, code: string): void { this.endpoints.setVersionCode(version, code); }
  setAllVersions(iterations: VersionedIteration[]): void { this.endpoints.setAllVersions(iterations); }
  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (rejectForeignRequest(req, res, LOOPBACK_ONLY)) return;
    const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
    try {
      const handled = await this.endpoints.handle(req, res, url.pathname, url);
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const explicitStatus = (err as { statusCode?: number }).statusCode;
      const status = explicitStatus ?? (message.includes('not found') || message.includes('Unknown') ? 404 : 500);
      if (!res.headersSent) {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: message }));
      }
    }
  }
}
