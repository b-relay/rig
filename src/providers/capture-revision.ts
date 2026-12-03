/** The revision of the capture wrapper's code. A wrapper keeps the code it started with for as long as its Service runs, so
 * it says this number when it starts, and rigd reports the Services whose wrapper says a lower one, or none (a wrapper from
 * before revisions). Raise it by one when running wrappers should be replaced, not on every change: each report asks the
 * user to restart that Service's whole Target. tests/capture-revision.test.ts asks whenever the wrapper's code changes. */
export const CAPTURE_REVISION = 1;
