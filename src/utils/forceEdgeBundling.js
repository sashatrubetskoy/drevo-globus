/**
 * Force Directed Edge Bundling (FDEB) algorithm implementation
 * Based on: www.win.tue.nl/~dholten/papers/forcebundles_eurovis.pdf
 * Original author: Corneliu S. (github.com/upphiminn)
 * Converted to ES module
 */

export function createForceEdgeBundling() {
  let data_nodes = {}; // {'nodeid':{'x':,'y':},..}
  let data_edges = []; // [{'source':'nodeid1', 'target':'nodeid2'},..]
  let compatibility_list_for_edge = [];
  let subdivision_points_for_edge = [];
  let K = 0.1; // global bundling constant controlling edge stiffness
  let S_initial = 0.1; // init. distance to move points
  let P_initial = 1; // init. subdivision number
  let P_rate = 2; // subdivision rate increase
  let C = 6; // number of cycles to perform
  let I_initial = 90; // init. number of iterations for cycle
  let I_rate = 0.6666667; // rate at which iteration number decreases
  let compatibility_threshold = 0.6;
  const eps = 1e-6;

  /*** Geometry Helper Methods ***/
  function vector_dot_product(p, q) {
    return p.x * q.x + p.y * q.y;
  }

  function edge_as_vector(P) {
    return {
      x: data_nodes[P.target].x - data_nodes[P.source].x,
      y: data_nodes[P.target].y - data_nodes[P.source].y,
    };
  }

  function edge_length(e) {
    if (
      Math.abs(data_nodes[e.source].x - data_nodes[e.target].x) < eps &&
      Math.abs(data_nodes[e.source].y - data_nodes[e.target].y) < eps
    ) {
      return eps;
    }
    return Math.sqrt(
      Math.pow(data_nodes[e.source].x - data_nodes[e.target].x, 2) +
        Math.pow(data_nodes[e.source].y - data_nodes[e.target].y, 2)
    );
  }

  function custom_edge_length(e) {
    return Math.sqrt(
      Math.pow(e.source.x - e.target.x, 2) + Math.pow(e.source.y - e.target.y, 2)
    );
  }

  function edge_midpoint(e) {
    return {
      x: (data_nodes[e.source].x + data_nodes[e.target].x) / 2.0,
      y: (data_nodes[e.source].y + data_nodes[e.target].y) / 2.0,
    };
  }

  function compute_divided_edge_length(e_idx) {
    let length = 0;
    for (let i = 1; i < subdivision_points_for_edge[e_idx].length; i++) {
      length += euclidean_distance(
        subdivision_points_for_edge[e_idx][i],
        subdivision_points_for_edge[e_idx][i - 1]
      );
    }
    return length;
  }

  function euclidean_distance(p, q) {
    return Math.sqrt(Math.pow(p.x - q.x, 2) + Math.pow(p.y - q.y, 2));
  }

  function project_point_on_line(p, Q) {
    const L = Math.sqrt(
      (Q.target.x - Q.source.x) * (Q.target.x - Q.source.x) +
        (Q.target.y - Q.source.y) * (Q.target.y - Q.source.y)
    );
    const r =
      ((Q.source.y - p.y) * (Q.source.y - Q.target.y) -
        (Q.source.x - p.x) * (Q.target.x - Q.source.x)) /
      (L * L);
    return {
      x: Q.source.x + r * (Q.target.x - Q.source.x),
      y: Q.source.y + r * (Q.target.y - Q.source.y),
    };
  }

  /*** Initialization Methods ***/
  function initialize_edge_subdivisions() {
    for (let i = 0; i < data_edges.length; i++) {
      if (P_initial === 1) {
        subdivision_points_for_edge[i] = [];
      } else {
        subdivision_points_for_edge[i] = [];
        subdivision_points_for_edge[i].push(data_nodes[data_edges[i].source]);
        subdivision_points_for_edge[i].push(data_nodes[data_edges[i].target]);
      }
    }
  }

  function initialize_compatibility_lists() {
    for (let i = 0; i < data_edges.length; i++) {
      compatibility_list_for_edge[i] = [];
    }
  }

  function filter_self_loops(edgelist) {
    const filtered = [];
    for (let e = 0; e < edgelist.length; e++) {
      if (
        data_nodes[edgelist[e].source].x != data_nodes[edgelist[e].target].x ||
        data_nodes[edgelist[e].source].y != data_nodes[edgelist[e].target].y
      ) {
        filtered.push(edgelist[e]);
      }
    }
    return filtered;
  }

  /*** Force Calculation Methods ***/
  function apply_spring_force(e_idx, i, kP) {
    const prev = subdivision_points_for_edge[e_idx][i - 1];
    const next = subdivision_points_for_edge[e_idx][i + 1];
    const crnt = subdivision_points_for_edge[e_idx][i];
    return {
      x: kP * (prev.x - crnt.x + next.x - crnt.x),
      y: kP * (prev.y - crnt.y + next.y - crnt.y),
    };
  }

  function apply_electrostatic_force(e_idx, i) {
    const sum_of_forces = { x: 0, y: 0 };
    const compatible_edges = compatibility_list_for_edge[e_idx];

    for (let oe = 0; oe < compatible_edges.length; oe++) {
      const force = {
        x:
          subdivision_points_for_edge[compatible_edges[oe]][i].x -
          subdivision_points_for_edge[e_idx][i].x,
        y:
          subdivision_points_for_edge[compatible_edges[oe]][i].y -
          subdivision_points_for_edge[e_idx][i].y,
      };

      if (Math.abs(force.x) > eps || Math.abs(force.y) > eps) {
        const diff =
          1 /
          Math.pow(
            custom_edge_length({
              source: subdivision_points_for_edge[compatible_edges[oe]][i],
              target: subdivision_points_for_edge[e_idx][i],
            }),
            1
          );
        sum_of_forces.x += force.x * diff;
        sum_of_forces.y += force.y * diff;
      }
    }
    return sum_of_forces;
  }

  function apply_resulting_forces_on_subdivision_points(e_idx, P, S) {
    const kP = K / (edge_length(data_edges[e_idx]) * (P + 1));
    const resulting_forces = [{ x: 0, y: 0 }];

    for (let i = 1; i < P + 1; i++) {
      const spring_force = apply_spring_force(e_idx, i, kP);
      const electrostatic_force = apply_electrostatic_force(e_idx, i);
      resulting_forces.push({
        x: S * (spring_force.x + electrostatic_force.x),
        y: S * (spring_force.y + electrostatic_force.y),
      });
    }
    resulting_forces.push({ x: 0, y: 0 });
    return resulting_forces;
  }

  /*** Edge Division Calculation Methods ***/
  function update_edge_divisions(P) {
    for (let e_idx = 0; e_idx < data_edges.length; e_idx++) {
      if (P === 1) {
        // Use copies to avoid mutating original node data
        const src = data_nodes[data_edges[e_idx].source];
        const tgt = data_nodes[data_edges[e_idx].target];
        subdivision_points_for_edge[e_idx].push({ x: src.x, y: src.y });
        subdivision_points_for_edge[e_idx].push(edge_midpoint(data_edges[e_idx]));
        subdivision_points_for_edge[e_idx].push({ x: tgt.x, y: tgt.y });
      } else {
        const divided_edge_length = compute_divided_edge_length(e_idx);
        const segment_length = divided_edge_length / (P + 1);
        let current_segment_length = segment_length;
        const new_subdivision_points = [];
        // Use copy to avoid mutating original node data
        const src = data_nodes[data_edges[e_idx].source];
        new_subdivision_points.push({ x: src.x, y: src.y });

        for (let i = 1; i < subdivision_points_for_edge[e_idx].length; i++) {
          let old_segment_length = euclidean_distance(
            subdivision_points_for_edge[e_idx][i],
            subdivision_points_for_edge[e_idx][i - 1]
          );

          while (old_segment_length > current_segment_length) {
            const percent_position = current_segment_length / old_segment_length;
            const new_x =
              subdivision_points_for_edge[e_idx][i - 1].x +
              percent_position *
                (subdivision_points_for_edge[e_idx][i].x -
                  subdivision_points_for_edge[e_idx][i - 1].x);
            const new_y =
              subdivision_points_for_edge[e_idx][i - 1].y +
              percent_position *
                (subdivision_points_for_edge[e_idx][i].y -
                  subdivision_points_for_edge[e_idx][i - 1].y);
            new_subdivision_points.push({ x: new_x, y: new_y });
            old_segment_length -= current_segment_length;
            current_segment_length = segment_length;
          }
          current_segment_length -= old_segment_length;
        }
        // Use copy to avoid mutating original node data
        const tgt = data_nodes[data_edges[e_idx].target];
        new_subdivision_points.push({ x: tgt.x, y: tgt.y });
        subdivision_points_for_edge[e_idx] = new_subdivision_points;
      }
    }
  }

  /*** Edge compatibility measures ***/
  function angle_compatibility(P, Q) {
    return Math.abs(
      vector_dot_product(edge_as_vector(P), edge_as_vector(Q)) /
        (edge_length(P) * edge_length(Q))
    );
  }

  function scale_compatibility(P, Q) {
    const lavg = (edge_length(P) + edge_length(Q)) / 2.0;
    return (
      2.0 /
      (lavg / Math.min(edge_length(P), edge_length(Q)) +
        Math.max(edge_length(P), edge_length(Q)) / lavg)
    );
  }

  function position_compatibility(P, Q) {
    const lavg = (edge_length(P) + edge_length(Q)) / 2.0;
    const midP = {
      x: (data_nodes[P.source].x + data_nodes[P.target].x) / 2.0,
      y: (data_nodes[P.source].y + data_nodes[P.target].y) / 2.0,
    };
    const midQ = {
      x: (data_nodes[Q.source].x + data_nodes[Q.target].x) / 2.0,
      y: (data_nodes[Q.source].y + data_nodes[Q.target].y) / 2.0,
    };
    return lavg / (lavg + euclidean_distance(midP, midQ));
  }

  function edge_visibility(P, Q) {
    const I0 = project_point_on_line(data_nodes[Q.source], {
      source: data_nodes[P.source],
      target: data_nodes[P.target],
    });
    const I1 = project_point_on_line(data_nodes[Q.target], {
      source: data_nodes[P.source],
      target: data_nodes[P.target],
    });
    const midI = { x: (I0.x + I1.x) / 2.0, y: (I0.y + I1.y) / 2.0 };
    const midP = {
      x: (data_nodes[P.source].x + data_nodes[P.target].x) / 2.0,
      y: (data_nodes[P.source].y + data_nodes[P.target].y) / 2.0,
    };
    return Math.max(0, 1 - (2 * euclidean_distance(midP, midI)) / euclidean_distance(I0, I1));
  }

  function visibility_compatibility(P, Q) {
    return Math.min(edge_visibility(P, Q), edge_visibility(Q, P));
  }

  function compatibility_score(P, Q) {
    return (
      angle_compatibility(P, Q) *
      scale_compatibility(P, Q) *
      position_compatibility(P, Q) *
      visibility_compatibility(P, Q)
    );
  }

  function are_compatible(P, Q) {
    return compatibility_score(P, Q) >= compatibility_threshold;
  }

  function compute_compatibility_lists() {
    for (let e = 0; e < data_edges.length - 1; e++) {
      for (let oe = e + 1; oe < data_edges.length; oe++) {
        if (are_compatible(data_edges[e], data_edges[oe])) {
          compatibility_list_for_edge[e].push(oe);
          compatibility_list_for_edge[oe].push(e);
        }
      }
    }
  }

  /*** Main Bundling Loop ***/
  function forcebundle() {
    let S = S_initial;
    let I = I_initial;
    let P = P_initial;

    initialize_edge_subdivisions();
    initialize_compatibility_lists();
    update_edge_divisions(P);
    compute_compatibility_lists();

    for (let cycle = 0; cycle < C; cycle++) {
      for (let iteration = 0; iteration < I; iteration++) {
        const forces = [];
        for (let edge = 0; edge < data_edges.length; edge++) {
          forces[edge] = apply_resulting_forces_on_subdivision_points(edge, P, S);
        }
        for (let e = 0; e < data_edges.length; e++) {
          for (let i = 0; i < P + 1; i++) {
            subdivision_points_for_edge[e][i].x += forces[e][i].x;
            subdivision_points_for_edge[e][i].y += forces[e][i].y;
          }
        }
      }
      S = S / 2;
      P = P * P_rate;
      I = I_rate * I;
      update_edge_divisions(P);
    }
    return subdivision_points_for_edge;
  }

  /*** Chainable Setters ***/
  forcebundle.nodes = function (nl) {
    if (arguments.length === 0) return data_nodes;
    data_nodes = nl;
    return forcebundle;
  };

  forcebundle.edges = function (ll) {
    if (arguments.length === 0) return data_edges;
    data_edges = filter_self_loops(ll);
    return forcebundle;
  };

  forcebundle.bundling_stiffness = function (k) {
    if (arguments.length === 0) return K;
    K = k;
    return forcebundle;
  };

  forcebundle.step_size = function (step) {
    if (arguments.length === 0) return S_initial;
    S_initial = step;
    return forcebundle;
  };

  forcebundle.cycles = function (c) {
    if (arguments.length === 0) return C;
    C = c;
    return forcebundle;
  };

  forcebundle.iterations = function (i) {
    if (arguments.length === 0) return I_initial;
    I_initial = i;
    return forcebundle;
  };

  forcebundle.iterations_rate = function (i) {
    if (arguments.length === 0) return I_rate;
    I_rate = i;
    return forcebundle;
  };

  forcebundle.subdivision_points_seed = function (p) {
    if (arguments.length === 0) return P_initial;
    P_initial = p;
    return forcebundle;
  };

  forcebundle.subdivision_rate = function (r) {
    if (arguments.length === 0) return P_rate;
    P_rate = r;
    return forcebundle;
  };

  forcebundle.compatibility_threshold = function (t) {
    if (arguments.length === 0) return compatibility_threshold;
    compatibility_threshold = t;
    return forcebundle;
  };

  return forcebundle;
}
