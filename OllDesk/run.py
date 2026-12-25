from dotenv import load_dotenv
load_dotenv()

from app import create_app

app = create_app()

if __name__ == "__main__":
    import os
    app.run(
        host=os.getenv("OLL_DESK_HOST", "127.0.0.1"),
        port=int(os.getenv("OLL_DESK_PORT", "3000")),
        debug=False,
        threaded=True,
    )
