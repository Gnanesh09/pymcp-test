import { createRequire } from "node:module";
import amplify from "@aws-amplifygen3/adapter-nextjs";

const adapterRequire = createRequire(import.meta.resolve("@aws-amplifygen3/adapter-nextjs"));
const { stop } = adapterRequire("esbuild");

export default {
  ...amplify,
  async onBuildComplete(context) {
    try {
      await amplify.onBuildComplete(context);
    } finally {
      // Adapter 1.1.1 can leave its bundler process open after packaging Next.js 16.
      await stop();
    }
  },
};
