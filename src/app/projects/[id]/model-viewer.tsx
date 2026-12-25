"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";

import { useT } from "@/lib/i18n/client";
import { resolveReference } from "@/lib/assets/references";
import { extension } from "@/lib/assets/shared";

type Props = { path: string; url: (path: string) => string; paths: string[] };

export default function ModelViewer({ path, url, paths }: Props) {
  const tr = useT();
  const box = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState(tr("Loading…"));
  const [clips, setClips] = useState(0);
  // Read through a ref: a new listing must not reload the model.
  const latest = useRef({ url, paths });
  useEffect(() => {
    latest.current = { url, paths };
  });

  useEffect(() => {
    const element = box.current!;
    let gone = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      queueMicrotask(() => setStatus(tr("This browser cannot show 3D.")));
      return;
    }
    renderer.setSize(element.clientWidth, element.clientHeight);
    element.append(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 2.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(1, 2, 3);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(45, element.clientWidth / element.clientHeight, 0.01, 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    const clock = new THREE.Timer();
    let mixer: THREE.AnimationMixer | undefined;

    const show = (object: THREE.Object3D, animations: THREE.AnimationClip[] = []) => {
      if (gone) return;
      // Scaled and centred, so that any size of model fits the camera.
      const bounds = new THREE.Box3().setFromObject(object);
      const size = bounds.getSize(new THREE.Vector3()).length() || 1;
      const holder = new THREE.Group();
      holder.add(object);
      holder.scale.setScalar(2 / size);
      holder.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-2 / size);
      scene.add(holder);
      camera.position.set(1.4, 1, 1.8);
      controls.update();
      if (animations.length) {
        mixer = new THREE.AnimationMixer(object);
        mixer.clipAction(animations[0]).play();
      }
      setClips(animations.length);
      setStatus("");
    };
    const fail = () => !gone && setStatus(tr("Could not show this model. It may be damaged or use compression."));

    // The file is untrusted and can name other files: only ones in the repository are fetched.
    const manager = new THREE.LoadingManager();
    const own = latest.current.url(path);
    manager.setURLModifier((requested) =>
      requested === own ? requested : resolveReference(path, requested, latest.current.paths, latest.current.url));
    const material = new THREE.MeshStandardMaterial({ color: 0x9999aa });
    try {
      const kind = extension(path);
      if (kind === "glb" || kind === "gltf") new GLTFLoader(manager).load(own, (g) => show(g.scene, g.animations), undefined, fail);
      else if (kind === "obj") new OBJLoader(manager).load(own, (o) => show(o), undefined, fail);
      else if (kind === "stl") new STLLoader(manager).load(own, (g) => show(new THREE.Mesh(g, material)), undefined, fail);
      else new FBXLoader(manager).load(own, (o) => show(o, o.animations), undefined, fail);
    } catch {
      fail();
    }

    renderer.setAnimationLoop((time) => {
      clock.update(time);
      mixer?.update(clock.getDelta());
      renderer.render(scene, camera);
    });
    return () => {
      gone = true;
      renderer.setAnimationLoop(null);
      controls.dispose();
      scene.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        for (const m of [node.material].flat()) m.dispose();
      });
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [path, tr]);

  return (
    <div>
      <div ref={box} className="bg-muted relative h-80 w-full touch-none overflow-hidden rounded-md" />
      <p role="status" className="text-muted-foreground text-xs">
        {status || tr("Drag to turn, scroll to zoom.{a0}", { a0: clips ? ` Playing the first of ${clips} animations.` : "" })}
      </p>
    </div>
  );
}
