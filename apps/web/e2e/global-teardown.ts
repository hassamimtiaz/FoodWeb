import { fixtures } from "./global-setup";

export default function globalTeardown() {
  fixtures("clean");
}
