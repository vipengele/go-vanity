declare module "virtual:registry" {
  import type { Hosts } from "./registry.ts";

  const hosts: Hosts;
  export default hosts;
}
