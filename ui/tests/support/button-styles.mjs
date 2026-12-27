import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const sharedUi = join(import.meta.dirname, '../../src/shared/ui');

export const baseCss = readFileSync(join(sharedUi, 'base.css'), 'utf8');
export const buttonCss = readFileSync(join(sharedUi, 'Button.css'), 'utf8');
