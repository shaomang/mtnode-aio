# Judge

![diagram](img/judge.svg)

A text model decides whether the goal is met: yes leaves by the top port, no by the bottom one.

## Ports
- **In**: control pulse
- **Out**: top = **yes**, bottom = **no**

## Usage
- Enter the evaluation criteria in the **Criteria** text box on the node
- Text wired into the node is handed to the model as existing results

## Notes
- With no text provider that has an API key, the judge fails to start and reports an error.
