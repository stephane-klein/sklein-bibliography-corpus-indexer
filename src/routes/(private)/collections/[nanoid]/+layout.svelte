<script>
    // The collection body stylesheet is generated from the allowed utility list
    // and loaded here only, so the rest of the site does not ship it.
    import "./collections-body.css";

    let { children } = $props();
</script>

{@render children()}
