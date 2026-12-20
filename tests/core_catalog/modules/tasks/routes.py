from module_platform.sdk import Context, Request, route


@route("POST", "/echo")
def echo(ctx: Context, request: Request) -> dict:
    return {
        "person": ctx.person and ctx.person["id"],
        "headers": request.headers,
        "query": request.query,
        "body": request.json(),
    }


@route("GET", "/hello/{name}", public=True)
def hello(ctx: Context, request: Request, name: str) -> dict:
    return {"hello": name, "person": ctx.person, "headers": request.headers}
