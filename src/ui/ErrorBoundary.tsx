import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[pen]', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="crash-screen">
          <div className="crash-card">
            <h1 style={{ fontFamily: '"KaiTi", "Kaiti SC", serif' }}>
              牧场打了个盹
            </h1>
            <p>
              刚才那阵风吹乱了草，页面没接住。
              <br />
              重新铺开这片牧场就好。
            </p>
            <button
              className="stamp stamp--red"
              onClick={() => window.location.reload()}
            >
              重新铺开
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
