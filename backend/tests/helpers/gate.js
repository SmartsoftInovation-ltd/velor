// A nock reply that waits until the test opens the gate, so "a request is in flight" is a
// state the test controls instead of a delay() it hopes to land inside (which a loaded machine
// breaks).
//
// `hang` is a reply that never answers. With a short client timeout it makes a timeout that is
// certain: `.delay(500)` against a 100 ms timeout only held while the event loop was not
// starved, because an answer was on its way and a stalled loop could deliver it first.
// Three parameters: nock only waits for a callback when the function declares one
// eslint-disable-next-line no-unused-vars
const hang = (uri, body, cb) => {};

const gate = () => {
  let open;
  const opened = new Promise((resolve) => {
    open = resolve;
  });
  return {
    open: () => open(),
    // `fn(uri, body)` returns the usual [status, body] pair
    reply: (fn) => (uri, body, cb) => {
      opened.then(() => cb(null, fn(uri, body)));
    },
  };
};

module.exports = { gate, hang };
