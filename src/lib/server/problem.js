export function problem(status, detail, instance) {
    const titles = {
        400: "Bad Request",
        401: "Unauthorized",
        403: "Forbidden",
        404: "Not Found",
        409: "Conflict",
        411: "Length Required",
        413: "Payload Too Large",
        422: "Unprocessable Entity",
        500: "Internal Server Error",
        502: "Bad Gateway",
        503: "Service Unavailable",
    };

    return new Response(
        JSON.stringify({
            type: "about:blank",
            title: titles[status] || "Error",
            status,
            detail,
            instance,
        }),
        {
            status,
            headers: { "content-type": "application/problem+json" },
        },
    );
}
