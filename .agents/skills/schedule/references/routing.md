# Provider routing

Implementation and reflection use `routing.defaults` in `.noodle.toml`.
The project enables both installed CLIs. Cross-provider review uses:

| Provider | Model |
| --- | --- |
| Codex | `gpt-5.4` |
| Claude | `claude-opus-4-6` |

Use the alternate provider for the sequential review stage: `with: "claude"`
when Codex implements, or `with: "codex"` when Claude implements. Set the model
from this table and `runtime: "process"`. A provider failure is a blocker,
not permission to silently bypass review. Models follow the upstream install
recommendations; change this table deliberately when changing providers.
