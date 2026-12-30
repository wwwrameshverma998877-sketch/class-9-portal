# Agent workflow

For each new task, follow this workflow:

1. Start Agent 1 to implement all features and requirements provided for the task.
2. After implementation is complete, start Agent 2 to test the changes, identify bugs and issues, and fix them.
3. Complete the remaining documentation and other final tasks after testing.
4. If an agent stops or gets stuck, send it a follow-up message instructing it to continue until its assigned task is complete.
5. Start a fresh agent for every new task rather than reusing an existing agent.
6. Assign agents sequentially, not simultaneously, and use no more than four agents for a single task.
7. Delegate the work to agents; do not perform the implementation directly.
8. Read every file in the system before working.
