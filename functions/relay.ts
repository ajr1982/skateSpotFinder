// Cloudflare Pages Function at /relay: the API's outbound requests go through here.
// The logic is in deploy/relay.ts, where it's tested.
import { relay, type RelayEnv } from '../deploy/relay';

export const onRequest = ({ request, env }: { request: Request; env: RelayEnv }) =>
  relay(request, env);
