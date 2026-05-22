import asyncio

from claude_helper import ask_claude


async def file_analysis_example(file_path: str) -> str:
    return await ask_claude(
        prompt=f"Read {file_path} and summarize errors",
        tools=["Read", "Grep", "Glob"],
    )


async def auto_fix_example(file_path: str) -> str:
    return await ask_claude(
        prompt=f"Find bug in {file_path} and fix it",
        tools=["Read", "Edit", "Write", "Glob", "Grep"],
        permission_mode="acceptEdits",
    )


async def run_commands_example() -> str:
    return await ask_claude(
        prompt="Run tests and report failures",
        tools=["Bash", "Read", "Grep"],
    )


async def main() -> None:
    sample_path = "backend/src/server.js"

    analysis = await file_analysis_example(sample_path)
    print("\n=== FILE ANALYSIS ===")
    print(analysis)

    auto_fix = await auto_fix_example(sample_path)
    print("\n=== AUTO FIX ===")
    print(auto_fix)

    test_report = await run_commands_example()
    print("\n=== RUN COMMANDS ===")
    print(test_report)


if __name__ == "__main__":
    asyncio.run(main())
