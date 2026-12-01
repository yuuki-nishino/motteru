export function Login() {
	const failed = new URLSearchParams(location.search).has('loginError')
	return (
		<main className="screen center">
			<h1>motteru</h1>
			<p>家にあるものを、家族みんなで把握するための在庫アプリです。</p>
			{failed && <p className="error" role="alert">ログインできませんでした。もう一度お試しください。</p>}
			<a className="btn pri" href="/api/auth/google/login">
				Google でログイン
			</a>
		</main>
	)
}
