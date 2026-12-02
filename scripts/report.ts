/** Print the validation report: `npm run report` writes it to docs/VALIDATION.md. */

import { markdownReport } from "../src/validation.ts";

process.stdout.write(markdownReport());
