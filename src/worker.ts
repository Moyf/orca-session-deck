import { createDeckWorker } from "./deck-worker";
import { createDirectoryAdapter } from "./directory-adapter";

const worker = createDeckWorker(createDirectoryAdapter);
export default worker.activate;
export const deactivate = worker.deactivate;
