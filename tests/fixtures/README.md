# Test data for the recognition code

The tests in `tests/recognition.test.js` read every `.json` file in this folder.

- `synthetic.json` is made by `npm run fixtures` (`tools/make-fixtures.mjs`). It is not real phone data.
- To add real data, open the phone page, go to **Train**, and select **Export JSON**. Put the file in this folder, for example `real-2026-12-08.json`. Then run `npm test`.

A real file must have at least 21 examples of each gesture. The held-out test trains on the first 20 examples of each gesture and tests on the rest. You can add random movements that are not gestures in a `negatives` list (same format as `examples`). The tests then make sure that these movements stay below the confidence threshold.
