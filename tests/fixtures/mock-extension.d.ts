export function createMockPage(): any;
export function startMockExtension(opts: { base: string; sessionId: string; relayToken: string; page?: any; log?: (message: string) => void }): {
  stop(): void;
  done: Promise<void>;
  readonly polls: number;
  page: any;
};
