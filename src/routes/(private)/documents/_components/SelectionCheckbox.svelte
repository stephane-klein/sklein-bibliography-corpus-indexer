<script>
    let { checked = false, indeterminate = false, label, onchange } = $props();

    let input = $state();

    $effect(() => {
        if (input) {
            input.indeterminate = indeterminate;
        }
    });
</script>

<input
    bind:this={input}
    type="checkbox"
    class="h-4 w-4 cursor-pointer rounded border-gray-300 text-blue-600 focus:outline-2 focus:outline-blue-600"
    {checked}
    aria-label={label}
    onchange={(event) => onchange?.(event.currentTarget.checked)}
/>
