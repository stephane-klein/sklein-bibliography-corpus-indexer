<script>
    import { setContext, untrack } from "svelte";
    import {
        DOCUMENTS_DENSITY_CONTEXT,
        DOCUMENTS_DENSITY_COOKIE,
        DOCUMENTS_DENSITY_DENSE,
        DOCUMENTS_DENSITY_DETAILED,
        DOCUMENTS_DENSITY_MAX_AGE,
    } from "#lib/shared/documents-density.js";

    let { children, data } = $props();

    let dense = $state(untrack(() => data.dense));

    function setDense(value) {
        dense = value;
        document.cookie = `${DOCUMENTS_DENSITY_COOKIE}=${
            value ? DOCUMENTS_DENSITY_DENSE : DOCUMENTS_DENSITY_DETAILED
        }; path=/; max-age=${DOCUMENTS_DENSITY_MAX_AGE}; SameSite=Lax`;
    }

    // The documents page renders the switch and owns the value through this
    // context; the header no longer carries a page-specific control.
    setContext(DOCUMENTS_DENSITY_CONTEXT, {
        get dense() {
            return dense;
        },
        setDense,
    });
</script>

{@render children()}
