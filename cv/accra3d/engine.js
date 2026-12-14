// Shared by Accra and the light renderer. Keep the namespace mutable
// because the showroom installs its colour adapter once on startup.
import { OrbitControls } from 'three128/examples/jsm/controls/OrbitControls.js';
import { Sky } from 'three128/examples/jsm/objects/Sky.js';
import { BufferGeometryUtils } from 'three128/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ACESFilmicToneMapping, AdditiveBlending, BackSide, BoxGeometry, BufferAttribute,
  BufferGeometry, CanvasTexture, CatmullRomCurve3, CircleGeometry, ClampToEdgeWrapping,
  Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, DynamicDrawUsage,
  Euler, ExtrudeGeometry, Float32BufferAttribute, FogExp2, Frustum, Group, HemisphereLight,
  IcosahedronGeometry, InstancedMesh, LatheGeometry, LineBasicMaterial, LineCurve3,
  LineSegments, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshDepthMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, PCFShadowMap, PCFSoftShadowMap,
  PMREMGenerator, PerspectiveCamera, PlaneGeometry, PointLight, Points, PointsMaterial,
  QuadraticBezierCurve3, Quaternion, RGBADepthPacking, Raycaster, RepeatWrapping,
  RingGeometry, Scene, ShaderMaterial, Shape, ShapeGeometry, SphereGeometry, SpotLight,
  TorusGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer, sRGBEncoding,
  DataTexture, CubeUVReflectionMapping, RGBEEncoding, NearestFilter, Matrix3, Vector4,
  WebGLRenderTarget, FloatType, HalfFloatType, RGBAFormat, LinearEncoding,
  WebGLCubeRenderTarget, LinearMipmapLinearFilter, LinearFilter, OrthographicCamera,
} from 'three128';
window.THREE = { OrbitControls, Sky, BufferGeometryUtils,
  ACESFilmicToneMapping, AdditiveBlending, BackSide, BoxGeometry, BufferAttribute,
  BufferGeometry, CanvasTexture, CatmullRomCurve3, CircleGeometry, ClampToEdgeWrapping,
  Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, DynamicDrawUsage,
  Euler, ExtrudeGeometry, Float32BufferAttribute, FogExp2, Frustum, Group, HemisphereLight,
  IcosahedronGeometry, InstancedMesh, LatheGeometry, LineBasicMaterial, LineCurve3,
  LineSegments, MathUtils, Matrix4, Mesh, MeshBasicMaterial, MeshDepthMaterial,
  MeshPhysicalMaterial, MeshStandardMaterial, PCFShadowMap, PCFSoftShadowMap,
  PMREMGenerator, PerspectiveCamera, PlaneGeometry, PointLight, Points, PointsMaterial,
  QuadraticBezierCurve3, Quaternion, RGBADepthPacking, Raycaster, RepeatWrapping,
  RingGeometry, Scene, ShaderMaterial, Shape, ShapeGeometry, SphereGeometry, SpotLight,
  TorusGeometry, TubeGeometry, Vector2, Vector3, WebGLRenderer, sRGBEncoding,
  DataTexture, CubeUVReflectionMapping, RGBEEncoding, NearestFilter, Matrix3, Vector4,
  WebGLRenderTarget, FloatType, HalfFloatType, RGBAFormat, LinearEncoding,
  WebGLCubeRenderTarget, LinearMipmapLinearFilter, LinearFilter, OrthographicCamera,
};
