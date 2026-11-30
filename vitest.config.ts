import {defineConfig} from 'vitest/config';
import path from 'node:path';
export default defineConfig({resolve:{alias:{'@':path.resolve('frontend/src')}},test:{environment:'node',include:['**/*.test.ts','**/*.test.tsx'],exclude:['**/node_modules/**','dist/**'],testTimeout:20000,env:{PRODUCT_ANATOMY:'off'}}});
