# RTOS Studio

Browser based prototype for editing a FreeRTOS architecture in code and as a graph.

## Run locally

```bash
npm install
npm run dev
```

`npm run build` creates the production site in `dist/`.

## Current prototype

- Monaco editor for C/C++ and a React Flow architecture canvas.
- Extracts common `xTaskCreate`, `xQueueCreate`, semaphore/mutex creation, and `xTimerCreate` calls into a shared resource model.
- Shows task-to-resource links inferred from calls in task bodies. Links drawn between a task and a resource are written into the source as `@rtos-link` comments, so they persist and can be reopened from code.
- Adding and removing a resource in the graph updates the source. Renaming a component in the inspector updates its code references.

The current analyzer intentionally handles a common FreeRTOS subset with lightweight source scanning. It is a prototype, not a complete C/C++ parser: macros, complex expressions, conditional compilation, aliases, and arbitrary FreeRTOS APIs need a Tree-sitter based analysis layer before relying on it for larger projects.
