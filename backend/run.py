"""启动脚本：python run.py [--port 8000]"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import uvicorn  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description="启动 AI 智能题库系统")
    parser.add_argument("--host", default=os.getenv("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("PORT", "8000")))
    parser.add_argument("--reload", action="store_true", help="开发模式，代码热重载")
    args = parser.parse_args()

    print(f"服务启动：http://{args.host}:{args.port}  （API 文档 /api/docs）")
    uvicorn.run("app.main:app", host=args.host, port=args.port, reload=args.reload)


if __name__ == "__main__":
    main()
