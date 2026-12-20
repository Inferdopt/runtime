from module_platform.sdk import Context, Request, Response, route


@route("GET", "/load")
def load(ctx: Context, request: Request) -> dict:
    machines = ctx.records("machine").list(sort="name", limit=200)
    return {
        "rows": [
            {"machine": m["name"], "planned": m["planned_hours"], "free": m["left_hours"]}
            for m in machines
        ]
    }


# What a page of a module could carry: the runtime serves each without scripts.
PAGES = {
    "svg": ("image/svg+xml", {}),
    "html": ("text/html; charset=utf-8", {}),
    "xhtml": ("application/xhtml+xml", {}),
    "relabelled": ("application/json", {"content-type": "text/html"}),
    "loosened": ("text/html", {"content-security-policy": "default-src *"}),
    "cookie": ("text/plain", {"Set-Cookie": "inferdopt_session=planted; Path=/"}),
}


@route("GET", "/page/{kind}", public=True)
def page(ctx: Context, request: Request, kind: str) -> Response:
    media, headers = PAGES[kind]
    return Response(200, media, "<svg onload='alert(1)'><script>alert(1)</script></svg>", headers)
