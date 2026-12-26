import Button from 'components/Button/Button.react';
import React from 'react';
import styles from './BrowserFooter.scss';
import FooterStats from './FooterStats.react';

class BrowserFooter extends React.Component {
  state = {
    pageInput: (Math.floor(this.props.skip / this.props.limit) + 1).toString(),
  };

  componentDidUpdate(prevProps) {
    if (prevProps.count && this.props.count === 0 && prevProps.count !== 0) {
      this.props.setSkip(0);
      this.setState({ pageInput: '1' });
    }

    if (prevProps.skip !== this.props.skip) {
      this.setState({ pageInput: (Math.floor(this.props.skip / this.props.limit) + 1).toString() });
    }
  }

  handleLimitChange = event => {
    // Check if there are selected rows
    if (this.props.hasSelectedRows && !window.confirm(this.props.selectedRowsMessage)) {
      return;
    }
    const newLimit = parseInt(event.target.value, 10);
    // This also goes to the first page
    this.props.setLimit(newLimit);
    this.setState({ pageInput: '1' });
  };

  handlePageChange = newSkip => {
    const { skip, count } = this.props;
    // An earlier page can always be opened, a later one if it has objects or the objects are not counted
    if (newSkip >= 0 && (newSkip < skip || count === undefined || newSkip < count)) {
      // Check if there are selected rows
      if (this.props.hasSelectedRows && !window.confirm(this.props.selectedRowsMessage)) {
        return;
      }
      this.props.setSkip(newSkip);
      this.setState({ pageInput: (Math.floor(newSkip / this.props.limit) + 1).toString() });
    }
  };

  handleInputChange = e => {
    this.setState({ pageInput: e.target.value });
  };

  validateAndApplyPage = () => {
    const { limit, count } = this.props;
    let newPage = parseInt(this.state.pageInput, 10);

    if (isNaN(newPage) || newPage < 1) {
      newPage = 1;
    } else if (newPage > Math.ceil(count / limit)) {
      newPage = Math.ceil(count / limit);
    }

    this.setState({ pageInput: newPage.toString() });
    this.handlePageChange((newPage - 1) * limit);
  };

  handleKeyDown = e => {
    if (e.key === 'Enter') {
      this.validateAndApplyPage();
    }
  };

  render() {
    const { skip, count, limit, rows, unknownCount, selectedCellsCount, selectedData } = this.props;
    const totalPages = Math.ceil(count / limit);
    // Without a count, the page ends at its last row, or at the page size while the rows are loading
    const end = Math.min(count ?? skip + (rows ?? limit), skip + limit);

    return (
      <div className={styles.footer}>
        <span><strong>{count === undefined ? unknownCount : count.toLocaleString()}</strong> objects</span>
        <span style={{ color: 'lightgray' }}>|</span>
        <select value={limit} onChange={this.handleLimitChange}>
          {[10, 20, 50, 100, 200, 500, 1000].map(size => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
        <span>per page</span>
        <span style={{ color: 'lightgray' }}>|</span>
        <span>Objects {(skip + 1).toLocaleString()} to {end.toLocaleString()}</span>
        {selectedCellsCount > 0 && (
          <>
            <span style={{ color: 'lightgray' }}>|</span>
            <span><strong>{selectedCellsCount.toLocaleString()}</strong> cells selected</span>
          </>
        )}
        {selectedData?.length > 0 && (
          <>
            <span style={{ color: 'lightgray' }}>|</span>
            <FooterStats data={selectedData} />
          </>
        )}
        <span style={{ marginLeft: 'auto' }}></span>
        <span>Page</span>
        <input
          type="text"
          style={{ width: `${Math.max(this.state.pageInput.length + 1, 3)}ch` }}
          value={this.state.pageInput}
          onChange={this.handleInputChange}
          onBlur={this.validateAndApplyPage}
          onKeyDown={this.handleKeyDown}
        />
        <span>of {count === undefined ? unknownCount : totalPages.toLocaleString()}</span>
        <span style={{ color: 'lightgray' }}>|</span>
        <Button
          value="⬅︎"
          width="80px"
          onClick={() => this.handlePageChange(skip - limit)}
          disabled={skip === 0}
        />
        <Button
          value="⮕"
          width="80px"
          onClick={() => this.handlePageChange(skip + limit)}
          disabled={skip + limit >= count}
        />
      </div>
    );
  }
}

export default BrowserFooter;
