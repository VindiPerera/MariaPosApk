import { requireOptionalNativeModule } from 'expo';

export interface LanRequest { id: string; method: string; path: string; authorization: string; body: string; from: string }

interface LanNative {
  /** Listens on the shop's Wi-Fi and keeps the screen on, because Android pauses the app when it is off. */
  start(port: number): Promise<void>;
  stop(): Promise<void>;
  respond(id: string, status: number, body: string, contentType: string): void;
  /** This phone's address on the Wi-Fi, or '' without one. */
  getAddress(): string;
  send(host: string, port: number, method: string, path: string, authorization: string, body: string, timeoutMs: number): Promise<{ status: number; body: string }>;
  /** Lets a weighing scale on the same Wi-Fi connect. Every line it sends is an `onScaleLine` event. */
  startScale(port: number): Promise<void>;
  stopScale(): Promise<void>;
  addListener(event: 'onScaleLine', listener: (event: { line: string }) => void): { remove(): void };
  addListener(event: 'onScaleConnected', listener: (event: { count: number }) => void): { remove(): void };
  addListener(event: 'onRequest', listener: (request: LanRequest) => void): { remove(): void };
}

/** null where the native part is missing, such as in tests. */
export const Lan = requireOptionalNativeModule<LanNative>('Lan');
