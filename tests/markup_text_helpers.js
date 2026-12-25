// The text of server-rendered markup, entities left encoded. React escapes "<" and ">" in text and attribute values,
// so every "<" opens a tag or comment that the next ">" closes, and only what follows that ">" is text.
function markupText(html) {
    const [leading, ...chunks] = html.split('<');
    return leading + chunks.map(chunk => {
        const end = chunk.indexOf('>');
        if (end === -1) throw new Error(`unclosed tag: <${chunk.slice(0, 40)}`);
        return chunk.slice(end + 1);
    }).join('');
}

module.exports = { markupText };
