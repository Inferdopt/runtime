from module_platform.sdk import Context, NotFound, Request, Response, route


def _visit(ctx: Context, code: str) -> dict:
    visit = ctx.system().records("visit").find({"code": code})
    if visit is None:
        raise NotFound("Diesen Besuch gibt es nicht.")
    return visit


@route("GET", "/confirm/{code}", public=True)
def confirm_page(ctx: Context, request: Request, code: str) -> str:
    visit = _visit(ctx, code)
    return (
        f"<h1>Besuch am {visit['day']:%d.%m.%Y}</h1><form method='post'><button>Ja</button></form>"
    )


@route("POST", "/confirm/{code}", public=True)
def confirm(ctx: Context, request: Request, code: str) -> Response:
    ctx.system().call("confirm", _visit(ctx, code)["id"])
    return Response.redirect(ctx.url(f"/confirm/{code}"))


@route("GET", "/mine")
def mine(ctx: Context, request: Request) -> dict:
    limit = int(request.query.get("limit", "10"))
    return {"person": ctx.person["name"], "visits": ctx.records("visit").list(limit=limit)}


@route("POST", "/echo")
def echo(ctx: Context, request: Request) -> Response:
    sent = {"json": request.json(), "form": request.form(), "headers": sorted(request.headers)}
    return Response.json(sent, status=201)


@route("GET", "/nothing", public=True)
def nothing(ctx: Context, request: Request) -> None:
    return None
