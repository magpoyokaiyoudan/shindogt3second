SHINDO GT3 Phase56 — WebGPU migration prototype (experimental)

Phase55から独立したZIPです。元のindex.htmlと素材を残したまま、走行画面に別の描画経路を実装しました。完全移植・実機検証済み版ではありません。

使い方:
1. ZIPの中身を既存版と別のGitHub Pagesのフォルダまたはテスト用リポジトリにアップロード。
2. HTTPSの公開ページを開く。既定はPhase55互換のWebGL。
3. SETTINGS > RENDERER: WEBGL をタップし、WEBGPU (BETA) になったことを確認する。または URL に ?webgpu=1 を付ける。
4. レースを開始。FPS欄に「GPU」が表示されれば、新しい描画経路が有効。メニュー・写真・リプレイは従来のWebGL。設定ボタンをもう一度押すと元に戻る。
5. GPU初期化・描画・デバイスエラー時はWebGLに戻る。ブラウザ全体が終了した場合は手動で ?webgpu=1 のないURLから再起動する。
6. 開発者コンソール window.__phase56() で requested/ready/backend/error、FPS、GPU経路の描画回数、未対応オブジェクト数等を確認できる。CPU送出時間はGPU実行時間ではない。

新実装:
- Three.js r180のWebGPURendererを実験経路で使用。WebGLフォールバックをWebGPUとして表示しない。既定のWebGLにはr128を維持。
- 従来の車両、コース、走行、NPC、入力、セーブ等のコードを維持し、走行時のメイン描画を切り替える。
- BufferGeometry、InstancedMesh、基本材質、PBR材質、テクスチャ、照明、カメラ、霧を新エンジンへ橋渡し。CPU側の頂点配列は共有。
- ガラスのフレネル透明度、雪の色、濡れによる色変化、樹木の簡易揺れ、濡れた路面の粗さをTSLで実装。
- 天候・時間帯の色に基づく簡易HDR空・環境マップ、ACESトーンマッピング、影を使用する設計。
- 走行中のWebGLメイン描画と従来の反射/ポスト処理を停止し、旧描画ターゲットの一部を解放。実験経路のキャッシュは期限切れ・走行終了で回収。
- Phase55の60FPS目標の描画スケジューラ、動的解像度などを継承。

未完了・重要な制約:
- 従来の動的なキューブ反射、雨天の平面反射、特殊な雲・空、街灯・雨雪パーティクル、一部GLSLによる材質効果、ブルーム等のポストエフェクト、写真・リプレイのWebGPU移植は未完了。WebGPUでは外観に差が出る。元のWebGL版では従来効果を維持。
- 新Three.jsはjsDelivrからブラウザで取得する。実験経路を使うにはインターネット接続とWebGPU対応HTTPSブラウザが必要。CDNの取得に失敗したらWebGLへ戻る。こちらの実行環境は外部モジュールの取得・ブラウザのサイト起動が制限されたため、実際のGPU描画やフレームレートは未検証。
- WebGLとWebGPUのGPUメモリが一時的に共存するため、低メモリ端末では実験版が逆に重い可能性がある。60FPSやクラッシュ解消は保証しない。
- 全インラインJavaScript、追加mjsのNode構文検査、およびZIP整合性検査を実施。WebGPUシェーダーの実機コンパイルは未検証。
- 公式仕様: https://threejs.org/manual/pages/webgpurenderer
