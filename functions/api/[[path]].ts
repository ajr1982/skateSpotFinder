// Cloudflare Pages Function for every /api/* path (the [[path]] file name matches them all).
// The logic is in deploy/proxy.ts, where it's tested.
import { forwardToApi, type ProxyEnv } from '../../deploy/proxy';

export const onRequest = ({ request, env }: { request: Request; env: ProxyEnv }) =>
  forwardToApi(request, env);
