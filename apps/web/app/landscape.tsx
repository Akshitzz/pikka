import { Daylight } from "./movement";
// Draw on a low-resolution grid so the ridgelines and pines share a pixel size.
function ridge(points: number[], color: string, height: number, seed: number) {
  function rand() {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  }
  let path = "M0 165";
  let trees = "";
  for (let x = 0; x < 480; x++) {
    const t = (x / 480) * (points.length - 1);
    const i = Math.floor(t);
    const y = Math.round(
      points[i]! +
        (points[i + 1]! - points[i]!) * (t - i) +
        Math.sin(x / 4) * 1.3 +
        Math.sin(x / 1.8) * 0.65 +
        rand() * 1.7,
    );
    path += "V" + y + "h1";
    if (height && rand() < 0.17) {
      const h = Math.round(height * (0.25 + rand() * 0.75));
      trees += "M" + x + " " + (y - h) + "h1v" + (h + 3) + "h-1Z";
      for (let k = 2; k < h - 1; k++) {
        const w = Math.floor(k * 0.21 * (0.6 + rand() * 0.6));
        trees +=
          "M" +
          (x - w) +
          " " +
          (y - h + k) +
          "h" +
          (2 * w + 1) +
          "v1h-" +
          (2 * w + 1) +
          "Z";
      }
    }
  }
  return <path fill={color} d={path + "V165Z" + trees} />;
}

export function Landscape() {
  return (
    <Daylight>
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 480 164"
        preserveAspectRatio="none"
        shapeRendering="crispEdges"
      >
        <path
          fill="#fff8e9"
          d="M0 28h12v-3h6v-4h13v2h6v4h10v2h14v2H0ZM63 42h16v-3h8v-3h13v3h7v3h15v2H63ZM376 40h6v-3h8v-2h8v2h4v2h13v2h-39ZM433 32h17v-3h7v-4h15v3h8v6h-47ZM23 48h16v1H23ZM342 26h18v1h-18Z"
        />
        {ridge(
          [51, 42, 62, 49, 73, 68, 80, 79, 68, 72, 67, 54, 62, 48, 56, 39, 51],
          "#ffc08a",
          0,
          73,
        )}
        {ridge(
          [61, 70, 56, 74, 84, 81, 93, 88, 80, 82, 80, 76, 71, 66, 78, 64, 56],
          "#ff9856",
          0,
          45,
        )}
        {ridge(
          [
            70, 86, 80, 95, 90, 104, 111, 110, 110, 115, 90, 86, 94, 86, 73, 80,
            68,
          ],
          "#e96939",
          9,
          12,
        )}
        {ridge(
          [
            89, 98, 112, 103, 117, 120, 121, 127, 120, 118, 126, 112, 115, 100,
            95, 103, 87,
          ],
          "#a63d2b",
          21,
          22,
        )}
        {ridge(
          [
            106, 126, 130, 137, 134, 140, 146, 152, 152, 148, 139, 144, 139,
            132, 120, 119, 104,
          ],
          "#562930",
          36,
          47,
        )}
        {ridge(
          [
            131, 146, 145, 150, 155, 157, 152, 158, 158, 158, 159, 153, 154,
            142, 145, 135, 132,
          ],
          "#241f26",
          46,
          32,
        )}
      </svg>
    </Daylight>
  );
}

export function Night() {
  return (
    <svg
      className="night"
      aria-hidden="true"
      preserveAspectRatio="none"
      viewBox="0 0 480 164"
      shapeRendering="crispEdges"
    >
      {Array.from({ length: 92 }, (_, i) => {
        const x = (i * 137 + i * i * 13) % 479;
        const y = (i * i * 7 + i * 23) % 125;
        if (x > 115 && x < 365 && y > 19) return null;
        return (
          <path
            key={i}
            fill={i % 3 === 0 ? "#ffca94" : "#ffffff80"}
            transform={"translate(" + x + " " + y + ")"}
            d={i % 9 === 0 ? "M0 -1h1v1h1v1H1v1H0V1h-1V0h1Z" : "M0 0h.6v.6H0Z"}
          />
        );
      })}
      {ridge(
        [107, 120, 114, 131, 127, 145, 150, 135, 132, 119, 109, 116, 90],
        "#613849",
        10,
        4,
      )}
      {ridge(
        [120, 127, 140, 135, 145, 150, 156, 144, 149, 133, 130, 123, 110],
        "#3c2838",
        16,
        31,
      )}
      {ridge(
        [126, 143, 149, 156, 155, 161, 157, 157, 152, 143, 139, 136, 122],
        "#211e26",
        29,
        53,
      )}
    </svg>
  );
}
