# Deepy mascot

A standalone DSH client bundle that places Deepy above the chat composer in `conversation.input.dock`. It does not change the theme or add settings. It bundles 18 animations:

- Idle: idle, look around, spout, sleep after a minute, and wake on input.
- Chat: thinking, typing, notification while awaiting input, music/building/conducting for increasingly busy sessions, compacting, happy on completion, and error on failure.
- Play: click the left or right half to poke, click rapidly three times to tickle, or press and move to trigger the drag pose.

Reduced motion uses still frames. The sprite sheets are not included in this repo. From `cost-tracker/`, run `python deepy/fetch_sheets.py` to download them from the original source, then `python deepy/build.py`, then reload the plugin. Without them the tracker works normally and Deepy stays hidden.

Adapted from [Nwflower/dsh-claude-style](https://github.com/Nwflower/dsh-claude-style/tree/adaddcb7a15ea4e74107cd831833365b735d4cfa), particularly `whale.ts`, `whale.css`, `mascot-frame.css`, `sheets.ts`, and the mascot player and signals. The original license notice is included.

Deepy artwork is by calmly-eating-bugs ([@wp3171216237](https://github.com/wp3171216237)). It is not redistributed here; `fetch_sheets.py` downloads it from the [original repo](https://github.com/Nwflower/dsh-claude-style/tree/adaddcb7a15ea4e74107cd831833365b735d4cfa/packages/assets/src/mascot/deepy), which ships it with the artist's permission.
