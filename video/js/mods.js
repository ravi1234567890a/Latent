// Feature modules. Each exports mount(A, P, kit) and is listed here on its own line.
// A.  the app (state, commands, playback).  P.  the panels.  kit: slider, param, section, drag and so on.
// A module can replace a tab with P.views.<tab> = body => {}, or add commands to A and P.
import * as workspace from './workspace.js';
import * as exporting from './export-panel.js';
import * as previews from './previews.js';
import * as keys from './keys.js';
import * as source from './source.js';
import * as titles from './titles.js';
import * as captions from './captions.js';
import * as sound from './sound.js';
import * as studio from './studio.js';
import * as timelineTools from './timeline-tools.js';
import * as color from './color.js';
import * as colorPage from './color-page.js';
import * as cutPage from './cut-page.js';

// prettier-ignore
export const MODS = [
  workspace.mount,
  previews.mount,
  keys.mount,
  source.mount,
  titles.mount,
  captions.mount,
  sound.mount,
  studio.mount,
  timelineTools.mount,
  exporting.mount,
  color.mount,
  colorPage.mount,
  cutPage.mount,
];
